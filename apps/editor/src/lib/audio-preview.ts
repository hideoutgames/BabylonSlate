import {
  mimeForAudioBytes,
  normalizeAudioPayload,
  pickWeightedAudioClip,
  resolveAudioPitch,
  type AudioPayload,
} from "@haptic/assets";
import { attachAudioLifecycle, type AudioPlaybackBackend } from "@haptic/render";

export type AudioPreviewPlayResult = {
  ok: boolean;
  voiceId?: string;
  clipChunkId?: string;
  pitch?: number;
  code?: string;
  message?: string;
};

export type AudioPreviewSession = {
  prefetch(payload: AudioPayload | Record<string, unknown>): Promise<void>;
  play(payload: AudioPayload | Record<string, unknown>): AudioPreviewPlayResult;
  /**
   * Applies the Audio's settings to the voice that plays: Volume and Pitch at once (Randomize Pitch keeps the voice's
   * pick, moved into the range), and Loop off lets the pass that plays end. `clipSeconds` is the clip's length.
   */
  update(payload: AudioPayload | Record<string, unknown>, clipSeconds: number | null): void;
  clipBytes(chunkId: string): Uint8Array | undefined;
  /** Seconds of the clip the current voice has played (pitch applied, loops not wrapped until Loop goes off); null before it starts. */
  playedSeconds(): number | null;
  stop(): void;
  dispose(): void;
};

export function createAudioPreviewSession(options: {
  backend: AudioPlaybackBackend;
  readChunk: (chunkId: string) => Promise<Uint8Array | null | undefined>;
  random?: () => number;
  onError?: (error: { code: string; message: string }) => void;
  onEnded?: () => void;
  now?: () => number;
}): AudioPreviewSession {
  const cache = new Map<string, Uint8Array>();
  const random = options.random ?? Math.random;
  const now = options.now ?? (() => performance.now());
  let voiceId: string | null = null;
  /** The clip seconds played at `at`, and the rate since. */
  let started: { at: number; rate: number; seconds: number } | null = null;
  /** What the current voice plays with. */
  let settings: { gain: number; loop: boolean; pitch: number } | null = null;
  let sequence = 0;
  let disposed = false;
  const lifecycle = attachAudioLifecycle(options.backend);
  const warm = options.backend.warmAsync();
  void warm.catch(() => {
    if (!disposed) options.onError?.({ code: "audio.engine_unavailable", message: "Audio preview is unavailable. Reopen the Audio to try again." });
  });

  const played = () => (started ? started.seconds + ((now() - started.at) / 1000) * started.rate : null);

  const stop = () => {
    if (!voiceId) return;
    const id = voiceId;
    voiceId = null;
    started = null;
    settings = null;
    options.backend.stop(id);
  };

  options.backend.onVoiceEnded = (id) => {
    if (voiceId !== id) return;
    voiceId = null;
    started = null;
    settings = null;
    options.backend.stop(id);
    options.onEnded?.();
  };

  return {
    async prefetch(payload: AudioPayload | Record<string, unknown>) {
      await warm;
      const audio = normalizeAudioPayload(payload);
      for (const clip of audio.clips) {
        const bytes = await options.readChunk(clip.chunkId);
        if (disposed) return;
        if (bytes && bytes.byteLength > 0) cache.set(clip.chunkId, bytes);
      }
    },
    clipBytes(chunkId: string) {
      return cache.get(chunkId);
    },
    play(payload: AudioPayload | Record<string, unknown>): AudioPreviewPlayResult {
      if (disposed) return { ok: false, code: "audio.preview_disposed", message: "Audio preview is closed." };
      lifecycle.resumeFromGesture();
      const audio = normalizeAudioPayload(payload);
      const clip = pickWeightedAudioClip(audio.clips, random);
      const bytes = cache.get(clip.chunkId);
      if (!bytes) {
        return {
          ok: false,
          code: "audio.preview_missing_source",
          message: "This Audio has no sound data to preview. Reimport it.",
        };
      }
      const pitch = resolveAudioPitch(audio, random);
      stop();
      const id = `preview-${++sequence}`;
      voiceId = id;
      settings = { gain: audio.volume, loop: audio.loop, pitch };
      const failed = () => {
        if (voiceId !== id || disposed) return;
        stop();
        options.onError?.({ code: "audio.play_failed", message: "The preview could not play, so it stopped. Play it again, or reimport the Audio if it fails again." });
      };
      void options.backend.unlockAsync().catch(failed);
      const playWork = options.backend.play({
        voiceId: id,
        assetGuid: "preview",
        source: bytes,
        playbackMode: audio.playbackMode,
        ...(audio.playbackMode === "streamed" ? { mimeType: mimeForAudioBytes(bytes) } : {}),
        gain: audio.volume,
        loop: audio.loop,
        spatial: null,
        reverbSend: false,
        clipChunkId: clip.chunkId,
      });
      void playWork.then(() => {
        if (voiceId !== id || disposed) {
          options.backend.stop(id);
          return;
        }
        // A setting changed while the voice was being made applies as it starts.
        const live = settings!;
        options.backend.setVoicePlaybackRate(id, live.pitch);
        if (live.gain !== audio.volume) options.backend.setVoiceGain(id, live.gain);
        if (live.loop !== audio.loop) options.backend.setVoiceLoop(id, live.loop);
        started = { at: now(), rate: live.pitch, seconds: 0 };
      }).catch(failed);
      return {
        ok: true,
        voiceId: id,
        clipChunkId: clip.chunkId,
        pitch,
      };
    },
    update(payload, clipSeconds) {
      if (!voiceId || !settings) return;
      const audio = normalizeAudioPayload(payload);
      const low = Math.min(audio.pitchMin, audio.pitchMax), high = Math.max(audio.pitchMin, audio.pitchMax);
      const pitch = audio.pitchRandom ? Math.min(high, Math.max(low, settings.pitch)) : audio.pitch;
      const previous = settings;
      settings = { gain: audio.volume, loop: audio.loop, pitch };
      // Not made yet: `play` applies the settings when it is.
      if (!started) return;
      if (pitch !== previous.pitch) {
        options.backend.setVoicePlaybackRate(voiceId, pitch);
        started = { at: now(), rate: pitch, seconds: played()! };
      }
      if (audio.volume !== previous.gain) options.backend.setVoiceGain(voiceId, audio.volume);
      if (audio.loop !== previous.loop) {
        options.backend.setVoiceLoop(voiceId, audio.loop);
        // The pass that plays is the last: its position counts from its own start.
        if (!audio.loop && clipSeconds) started = { at: now(), rate: pitch, seconds: played()! % clipSeconds };
      }
    },
    playedSeconds: played,
    stop,
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      lifecycle.dispose();
      options.backend.onVoiceEnded = null;
      cache.clear();
      options.backend.dispose();
    },
  };
}
