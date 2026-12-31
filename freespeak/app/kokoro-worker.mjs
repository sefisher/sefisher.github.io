const modelId = "onnx-community/Kokoro-82M-v1.0-ONNX";
let model;

async function loadModel() {
  const { KokoroTTS } = await import("https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js");
  return KokoroTTS.from_pretrained(modelId, {
    dtype: "q8",
    device: "wasm",
    progress_callback(event) {
      if (event.status === "progress" && event.file?.endsWith(".onnx") && Number.isFinite(event.progress)) {
        self.postMessage({ progress: Math.floor(Math.min(100, event.progress)) });
      }
    }
  });
}

function trimSilence(audio, sampleRate) {
  const threshold = .0015;
  let start = 0;
  let end = audio.length - 1;
  while (start < end && Math.abs(audio[start]) < threshold) start++;
  while (end > start && Math.abs(audio[end]) < threshold) end--;
  if (start === end) return new Float32Array(audio);
  // Preserve a short pause and leave room for quiet consonants at both ends.
  const from = Math.max(0, start - Math.round(sampleRate * .075));
  const to = Math.min(audio.length, end + 1 + Math.round(sampleRate * .11));
  return new Float32Array(audio.subarray(from, to));
}

self.onmessage = async ({ data: { text, voice, rate } }) => {
  try {
    model ??= loadModel().catch(error => {
      model = undefined;
      throw error;
    });
    const engine = await model;
    const { audio, sampling_rate: sampleRate } = await engine.generate(text, { voice, speed: rate });
    const samples = trimSilence(audio, sampleRate);
    self.postMessage({ samples, sampleRate }, [samples.buffer]);
  } catch (error) {
    console.error("Kokoro narration failed", error);
    self.postMessage({ error: true });
  }
};
