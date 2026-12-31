const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;

const models = {
  kokoro: { name: "Kokoro", worker: "./kokoro-worker.mjs", type: "module", size: 92 },
  kitten: { name: "KittenTTS", worker: "./kitten-worker.js", type: "classic", size: 25 }
};

export const neuralVoices = AudioContextClass && window.Worker && window.WebAssembly ? [
  { model: "kokoro", id: "af_heart", label: "Kokoro Heart (US English)" },
  { model: "kokoro", id: "am_michael", label: "Kokoro Michael (US English)" },
  { model: "kokoro", id: "bf_emma", label: "Kokoro Emma (UK English)" },
  { model: "kitten", id: "hugo", label: "KittenTTS Hugo (English)" }
].map(voice => ({ ...voice, value: `${voice.model}:${voice.id}`, modelSize: models[voice.model].size })) : [];

let context;
let worker;
let workerModel;
let workerReady = false;
let generation = Promise.resolve();

function generate(job) {
  const task = generation.then(() => {
    if (job.canceled) return;
    if (workerModel !== job.model) {
      worker?.terminate();
      worker = undefined;
      workerReady = false;
      workerModel = job.model;
    }
    const settings = models[job.model];
    worker ??= new Worker(new URL(settings.worker, import.meta.url), { type: settings.type });
    const currentWorker = worker;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => failWorker(`${settings.name} took too long to prepare audio.`), 180000);

      function failWorker(message) {
        clearTimeout(timer);
        currentWorker.terminate();
        worker = undefined;
        workerReady = false;
        reject(new Error(message));
      }

      currentWorker.onmessage = ({ data }) => {
        if (typeof data.progress === "number") {
          job.onProgress(data.progress);
          return;
        }
        if (data.error) {
          failWorker(`${settings.name} could not generate audio.`);
          return;
        }
        clearTimeout(timer);
        workerReady = true;
        resolve(data);
      };
      currentWorker.onerror = () => failWorker(`${settings.name} could not load on this device.`);
      currentWorker.postMessage({ text: job.text, voice: job.voice, rate: job.rate });
    });
  });
  generation = task.catch(() => {});
  return task;
}

export function createNeuralPlayer(model, onStatus) {
  const { name } = models[model];
  context ??= new AudioContextClass();
  const audioContext = context;
  const queue = [];
  let playing;
  let scheduled;
  let stopped = false;
  let paused = false;
  let waitStarted;
  let bufferTimer;

  function prepare(job, when) {
    const { samples, sampleRate } = job.audio;
    const buffer = audioContext.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);
    source.onended = () => {
      source.disconnect();
      if (stopped) return;
      queue.shift();
      playing = scheduled;
      scheduled = undefined;
      job.onEnd();
      if (!stopped) playing?.job.onStart();
      pump();
    };
    source.start(when);
    return { source, job, endsAt: when + buffer.duration };
  }

  function pump() {
    if (stopped || paused) return;
    if (playing) {
      const next = queue[1];
      if (!scheduled && next?.audio && playing.endsAt > audioContext.currentTime) {
        try {
          scheduled = prepare(next, playing.endsAt);
        } catch (error) {
          next.error = error;
          next.audio = undefined;
        }
      }
      return;
    }

    const job = queue[0];
    if (!job) return;
    if (job.error) {
      job.onError(job.error);
      return;
    }
    if (!job.audio) {
      onStatus(workerModel === model && workerReady ? "Preparing narration…" : `Loading ${name}…`);
      return;
    }

    const next = queue[1];
    const shortPassage = job.audio.samples.length / job.audio.sampleRate < 4;
    if (shortPassage && next && !next.audio && !next.error) {
      waitStarted ??= performance.now();
      const remaining = 1200 - (performance.now() - waitStarted);
      if (remaining > 0) {
        clearTimeout(bufferTimer);
        bufferTimer = setTimeout(pump, remaining);
        return;
      }
    }

    clearTimeout(bufferTimer);
    waitStarted = undefined;
    try {
      playing = prepare(job, audioContext.currentTime + .01);
      job.onStart();
      pump();
    } catch (error) {
      job.onError(error);
    }
  }

  // Start the audio context directly from the user's Play gesture.
  const unlocked = audioContext.resume();
  unlocked.catch(() => {
    if (!stopped) queue[0]?.onError(new Error("Tap Play to allow audio on this device."));
  });

  return {
    speak(text, voice, rate, onStart, onEnd, onError) {
      const job = {
        model, text, voice, rate, onStart, onEnd, onError,
        onProgress(progress) {
          if (!stopped && !paused && queue[0] === job) onStatus(progress < 100 ? `Loading ${name}… ${progress}%` : `Preparing ${name}…`);
        }
      };
      queue.push(job);
      generate(job).then(async audio => {
        await unlocked;
        if (stopped) return;
        job.audio = audio;
        pump();
      }).catch(error => {
        if (stopped) return;
        job.error = error;
        pump();
      });
      pump();
    },
    pause() {
      paused = true;
      audioContext.suspend().catch(() => {});
    },
    resume() {
      paused = false;
      audioContext.resume().then(pump).catch(() => {
        if (!stopped) queue[0]?.onError(new Error("Tap Play to resume audio."));
      });
    },
    stop() {
      stopped = true;
      clearTimeout(bufferTimer);
      for (const job of queue) job.canceled = true;
      queue.length = 0;
      for (const clip of [playing, scheduled]) {
        if (!clip) continue;
        clip.source.onended = null;
        clip.source.stop();
        clip.source.disconnect();
      }
      playing = undefined;
      scheduled = undefined;
    }
  };
}
