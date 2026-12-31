const sdkUrl = "https://cdn.jsdelivr.net/gh/KittenML/KittenTTS-web@c846fe92858f3447f4912226471f5a63983b3f94/examples/html/assets/kittentts-web.js";
let model;

async function loadModel() {
  importScripts(sdkUrl);
  return self.KittenTTSWeb.KittenTTS.create({ model: "nano-int8", analytics: false }, progress => {
    if (Number.isFinite(progress)) {
      self.postMessage({ progress: Math.floor(Math.min(1, Math.max(0, progress)) * 100) });
    }
  });
}

self.onmessage = async ({ data: { text, voice, rate } }) => {
  try {
    model ??= loadModel().catch(error => {
      model = undefined;
      throw error;
    });
    const engine = await model;
    const result = await engine.generate(text, { voice, speed: rate });
    const samples = new Float32Array(result.samples);
    self.postMessage({ samples, sampleRate: result.sampleRate }, [samples.buffer]);
  } catch (error) {
    console.error("KittenTTS narration failed", error);
    self.postMessage({ error: true });
  }
};
