import { CAPTURE_SAMPLE_RATE } from "./audio-constants.js";
import { describeError, log } from "./log.js";
import type { FinalModelSettings } from "./settings.js";
import type { TranscribeCppBackend } from "./transcription.js";

let localBackend: { path: string; backend: TranscribeCppBackend } | undefined;

/** Encode 16 kHz mono float PCM as a 16-bit RIFF WAV buffer. */
export function encodeWav(pcm: Float32Array, sampleRate = CAPTURE_SAMPLE_RATE): Uint8Array {
  const samples = Math.max(0, pcm.length);
  const dataBytes = samples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples; i += 1) {
    const clamped = Math.min(1, Math.max(-1, pcm[i] ?? 0));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }
  return new Uint8Array(buffer);
}

export type FinalTranscriptionOptions = {
  signal?: AbortSignal;
  language?: string;
};

/**
 * Send a finished take to an OpenAI-compatible audio transcription endpoint
 * (for example Speaches running faster-whisper-large-v3 on a GPU).
 */
async function transcribeWithCatalogModel(
  settings: Extract<FinalModelSettings, { type: "catalog" }>,
  pcm: Float32Array,
  options: FinalTranscriptionOptions,
): Promise<string> {
  if (pcm.length === 0) return "";
  options.signal?.throwIfAborted();
  const { TranscribeCppBackend } = await import("./transcription.js");
  if (!localBackend || localBackend.path !== settings.path) {
    await localBackend?.backend.dispose().catch(() => undefined);
    localBackend = { path: settings.path, backend: new TranscribeCppBackend(settings.path) };
  }
  await localBackend.backend.prepare();
  options.signal?.throwIfAborted();
  return localBackend.backend.transcribe(pcm, {
    signal: options.signal,
    language: options.language,
  });
}

/** Releases the cached local high-quality model, if one was loaded. */
export async function disposeFinalModel(): Promise<void> {
  const current = localBackend;
  localBackend = undefined;
  await current?.backend.dispose().catch((error: unknown) => {
    log.debug(`final model dispose failed: ${describeError(error)}`);
  });
}

export async function transcribeWithFinalModel(
  settings: FinalModelSettings,
  pcm: Float32Array,
  options: FinalTranscriptionOptions = {},
): Promise<string> {
  if (settings.type === "catalog") {
    return transcribeWithCatalogModel(settings, pcm, options);
  }
  if (pcm.length === 0) return "";
  options.signal?.throwIfAborted();

  const wav = encodeWav(pcm);
  const form = new FormData();
  form.append("file", new Blob([wav], { type: "audio/wav" }), "audio.wav");
  form.append("model", settings.model);
  if (options.language) form.append("language", options.language);

  const url = `${settings.baseUrl.replace(/\/+$/, "")}/audio/transcriptions`;
  const timeoutMs = settings.timeoutMs ?? 15_000;
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestAbort = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, requestAbort.signal, timeout])
    : AbortSignal.any([requestAbort.signal, timeout]);

  // Probe /health in parallel: if the endpoint is unreachable (for example a
  // Tailscale relay outage) abort the upload quickly and let the local model
  // fall back instead of waiting for undici's 10 s connect timeout.
  let requestFinished = false;
  try {
    const healthUrl = new URL(url);
    healthUrl.pathname = "/health";
    healthUrl.search = "";
    void fetch(healthUrl, { signal: AbortSignal.timeout(1_200) })
      .then((response) => {
        void response.body?.cancel?.().catch(() => undefined);
        return true;
      }, () => false)
      .then((reachable) => {
        if (!reachable && !requestFinished) {
          requestAbort.abort(new Error("final model endpoint unreachable"));
        }
      });
  } catch {
    // A malformed base URL fails in the main fetch below.
  }

  log.debug(`final model request: ${settings.model} at ${url}`);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : undefined,
      body: form,
      signal,
    });
    requestFinished = true;
  } catch (error) {
    requestFinished = true;
    if (options.signal?.aborted) throw error;
    if (requestAbort.signal.aborted) {
      const reason = requestAbort.signal.reason;
      throw reason instanceof Error ? reason : new Error("final model endpoint unreachable");
    }
    if (timeout.aborted) {
      throw new Error(`final model timed out after ${timeoutMs} ms`);
    }
    const cause = (error as { cause?: unknown }).cause;
    const detail = cause instanceof Error ? `: ${cause.message}` : "";
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${message}${detail}`);
  }

  if (!response.ok) {
    const body = (await response.text().catch(() => "")).trim().slice(0, 300);
    throw new Error(`final model returned HTTP ${response.status}${body ? `: ${body}` : ""}`);
  }

  const payload = (await response.json()) as { text?: unknown };
  if (typeof payload?.text !== "string") {
    throw new Error("final model response did not contain a text field");
  }
  return payload.text.trim();
}
