export const speech = typeof window !== "undefined" ? window.speechSynthesis : undefined;

// iPhone and iPad use the system synthesizer even before its voice list is available.
export const hasSystemVoice = typeof navigator !== "undefined" && (
  /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
);

export function availableVoices() {
  const all = speech?.getVoices() ?? [];
  const local = [];
  const browser = [];
  for (const voice of all) {
    if (voice.localService) local.push(voice);
    else browser.push(voice);
  }
  return [...local, ...browser];
}

export function localVoices() {
  return availableVoices();
}

export function speak(text, voice, rate, onStart, onEnd, onError) {
  const utterance = new SpeechSynthesisUtterance(text);
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  }
  utterance.rate = rate;
  utterance.onstart = onStart;
  utterance.onend = onEnd;
  utterance.onerror = onError;
  if (speech.paused) speech.resume();
  speech.speak(utterance);
  return utterance;
}
