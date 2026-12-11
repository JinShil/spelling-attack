import { hasWebGL, disposeGraphics } from "./graphics.js";
export { initGraphics, uploadMesh, resizeGraphics, drawMeshes, drawTriangles } from "./graphics.js";

const laserClip = "./sfx/blaster-2.mp3?v=2";
const explosionClip = "./sfx/epic-cinematic-explosion.mp3?v=2";
let game, events, frame, composing = false;
let radio, context, effectsBus, combatBus, laserBus, explosionBus, voiceBus, detachVoice;
let samples, noiseBuffer, laserPlayingUntil = 0;

export function readStorage(key) {
    try { return localStorage.getItem(key); } catch { return null; }
}
export function writeStorage(key, json) {
    try { localStorage.setItem(key, json); } catch { /* Storage is optional. */ }
}
export const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function connect(reference) {
    game = reference;
    radio = new Audio();
    radio.preload = "auto";
    events = new AbortController();
    const options = { signal: events.signal };
    const app = document.getElementById("app"), answer = document.getElementById("answer");
    function viewport() {
        app.style.setProperty("--view-h", (window.visualViewport?.height ?? innerHeight) + "px");
        app.style.setProperty("--view-top", (window.visualViewport?.offsetTop ?? 0) + "px");
    }
    viewport();
    window.visualViewport?.addEventListener("resize", viewport, options);
    window.visualViewport?.addEventListener("scroll", viewport, options);
    window.addEventListener("resize", viewport, options);
    document.addEventListener("visibilitychange", () => game.invokeMethod("VisibilityChanged", document.hidden), options);
    window.addEventListener("pagehide", () => game.invokeMethod("PageHidden"), options);
    document.addEventListener("keydown", e => {
        if (composing || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
        const onAnswer = document.activeElement === answer;
        if (onAnswer && e.key.length === 1 && e.key !== " ") return;
        if (game.invokeMethod("HandleKey", e.key, e.repeat, e.shiftKey, onAnswer, document.activeElement === document.body))
            e.preventDefault();
    }, options);
    function accept(deleting) {
        const accepted = game.invokeMethod("AcceptText", answer.value, deleting);
        if (answer.value !== accepted) answer.value = accepted;
    }
    answer.addEventListener("compositionstart", () => composing = true, options);
    answer.addEventListener("compositionend", () => { composing = false; accept(false); }, options);
    answer.addEventListener("input", e => {
        if (!composing && !e.isComposing) accept(e.inputType?.startsWith("delete") ?? false);
    }, options);
    function tick() {
        game.invokeMethod("Frame", app.clientWidth, app.clientHeight, devicePixelRatio || 1, hasWebGL());
        frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
}

export function showDialog(element) {
    if (!element.open) element.showModal();
    element.focus({ preventScroll: true });
}
export function closeDialog(element) { if (element.open) element.close(); }
export function wrapDialogTab(element, reverse) {
    const controls = element.querySelectorAll("button:enabled,input:enabled");
    const first = controls[0], last = controls[controls.length - 1];
    const atEdge = reverse ? document.activeElement === first || document.activeElement === element : document.activeElement === last;
    if (!atEdge || !first) return false;
    (reverse ? last : first).focus();
    return true;
}
export function focusEnd(element) {
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
}

export function unlockAudio() {
    if (!window.AudioContext) return;
    if (!context || context.state === "closed") {
        try { context = new AudioContext(); } catch { return; }
        effectsBus = context.createGain();
        effectsBus.gain.value = 0;
        effectsBus.connect(context.destination);

        // Limit overlapping lasers and explosions in the same audio frame.
        combatBus = context.createWaveShaper();
        const curve = new Float32Array(1025);
        const knee = .5, limit = .72;
        for (let i = 0; i < curve.length; i++) {
            const sample = 2 * i / (curve.length - 1) - 1;
            const magnitude = Math.abs(sample);
            const limited = magnitude <= knee ? magnitude :
                limit - (limit - knee) * Math.exp((knee - magnitude) / (limit - knee));
            curve[i] = Math.sign(sample) * limited;
        }
        combatBus.curve = curve;
        combatBus.connect(effectsBus);

        laserBus = context.createGain();
        laserBus.connect(combatBus);

        explosionBus = context.createDynamicsCompressor();
        explosionBus.threshold.value = -11;
        explosionBus.knee.value = 10;
        explosionBus.ratio.value = 8;
        explosionBus.release.value = .1;
        explosionBus.connect(combatBus);
        samples = new Map();
        noiseBuffer = null;
        laserPlayingUntil = 0;

        try {
            voiceBus = context.createGain();
            context.createMediaElementSource(radio).connect(voiceBus).connect(context.destination);
        } catch { voiceBus = null; }
    }
    if (context.state !== "running") context.resume().catch(() => {});
    void loadSample(laserClip);
    void loadSample(explosionClip);
}

async function loadSample(path) {
    const buffers = samples, audioContext = context;
    if (buffers.has(path)) return;
    buffers.set(path, null);
    try {
        const url = new URL(path, import.meta.url);
        const response = await fetch(url, { signal: events.signal });
        if (response.ok) {
            buffers.set(path, await audioContext.decodeAudioData(await response.arrayBuffer()));
            return;
        }
    } catch {
        // The synthesized effects cover loading and decoding failures.
    }
    buffers.delete(path);
}

function playSample(path, output, when, volume, playbackRate = 1) {
    const buffer = samples.get(path);
    if (!buffer) return null;
    const source = output.context.createBufferSource(), gain = output.context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;
    gain.gain.value = volume;
    source.connect(gain).connect(output);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start(when);
    return source;
}

export function setLevels(voice, effects) {
    radio.volume = voiceBus ? 1 : voice;
    voiceBus?.gain.setValueAtTime(voice, context.currentTime);
    effectsBus?.gain.setTargetAtTime(effects, context.currentTime, .025);
}
function playLayer(source, input, output, when, { peak, duration, attack = .008 }) {
    const gain = output.context.createGain();
    gain.gain.setValueAtTime(.001, when);
    gain.gain.exponentialRampToValueAtTime(peak, when + attack);
    gain.gain.exponentialRampToValueAtTime(.001, when + duration);
    input.connect(gain).connect(output);
    source.onended = () => {
        source.disconnect();
        if (input !== source) input.disconnect();
        gain.disconnect();
    };
    source.start(when);
    source.stop(when + duration + .015);
}

function sweepTone(output, when, type, sweep) {
    const oscillator = output.context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(sweep.from, when);
    oscillator.frequency.exponentialRampToValueAtTime(sweep.to, when + sweep.duration);
    playLayer(oscillator, oscillator, output, when, sweep);
}

function sweepNoise(output, when, type, sweep) {
    const ctx = output.context;
    if (!noiseBuffer) {
        noiseBuffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .8), ctx.sampleRate);
        const samples = noiseBuffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = .85;
    filter.frequency.setValueAtTime(sweep.from, when);
    filter.frequency.exponentialRampToValueAtTime(sweep.to, when + sweep.duration);
    source.connect(filter);
    playLayer(source, filter, output, when, sweep);
}

export function tone(frequency, endFrequency, delay, duration, sawtooth) {
    if (context?.state !== "running") return;
    sweepTone(effectsBus, context.currentTime + delay, sawtooth ? "sawtooth" : "triangle",
        { from: frequency, to: endFrequency, peak: .16, duration });
}

export function playLaser(letterIndex) {
    if (context?.state !== "running") return;
    const now = context.currentTime;
    // A slight pitch change makes the new attack audible over shots still playing.
    const playbackRate = now < laserPlayingUntil ? 1.03 + letterIndex * .03 : 1;
    const shot = playSample(laserClip, laserBus, now, .53, playbackRate);
    if (shot) {
        laserPlayingUntil = Math.max(laserPlayingUntil, now + shot.buffer.duration / playbackRate);
        return;
    }

    sweepNoise(laserBus, now, "bandpass",
        { from: 3200, to: 1200, peak: .41, attack: .001, duration: .042 });
    sweepTone(laserBus, now, "sawtooth",
        { from: 1900 + letterIndex * 130, to: 570 + letterIndex * 30, peak: .19, attack: .002, duration: .09 });
    sweepTone(laserBus, now, "triangle",
        { from: 410, to: 90, peak: .35, attack: .003, duration: .145 });
}

export function playExplosion(streak) {
    if (context?.state !== "running") return;
    const now = context.currentTime;
    // Give the blast's attack room over lasers that are still ringing out.
    laserBus.gain.cancelScheduledValues(now);
    laserBus.gain.setTargetAtTime(.3, now, .003);
    laserBus.gain.setTargetAtTime(1, now + .2, .09);
    if (playSample(explosionClip, combatBus, now, .7)) return;

    sweepNoise(explosionBus, now, "lowpass",
        { from: 4900, to: 250, peak: .60, attack: .002, duration: .64 });
    sweepTone(explosionBus, now + .003, "triangle",
        { from: 150 + Math.min(5, streak) * 5, to: 42, peak: .53, attack: .004, duration: .45 });
    sweepNoise(explosionBus, now + .045, "bandpass",
        { from: 1360, to: 210, peak: .24, attack: .012, duration: .38 });
}
export function stopVoice() {
    detachVoice?.();
    detachVoice = null;
    radio.pause();
}
export function playVoice(path, token, reload) {
    stopVoice();
    const url = new URL(path, document.baseURI).href;
    let started = false, active = true;
    const ended = () => { if (active && started && radio.ended) game.invokeMethod("VoiceEnded", token); };
    const failed = () => { if (active && radio.error) game.invokeMethod("VoiceFailed", token); };
    const paused = () => { if (active && started && radio.paused && !radio.ended) game.invokeMethod("VoiceFailed", token); };
    radio.addEventListener("ended", ended);
    radio.addEventListener("error", failed);
    radio.addEventListener("pause", paused);
    detachVoice = () => {
        active = false;
        radio.removeEventListener("ended", ended);
        radio.removeEventListener("error", failed);
        radio.removeEventListener("pause", paused);
    };
    try {
        if (reload || radio.src !== url) radio.src = url;
        else if (radio.error) radio.load();
        else radio.currentTime = 0;
        radio.play().then(() => {
            if (!active) return;
            started = true;
            game.invokeMethod("VoiceStarted", token, Number.isFinite(radio.duration) ? radio.duration : 5);
            ended();
        }).catch(() => { if (active) game.invokeMethod("VoiceFailed", token); });
    } catch { if (active) game.invokeMethod("VoiceFailed", token); }
}

export function disconnect() {
    cancelAnimationFrame(frame);
    events.abort();
    stopVoice();
    context?.close().catch(() => {});
    context = voiceBus = effectsBus = combatBus = laserBus = explosionBus = samples = noiseBuffer = null;
    disposeGraphics();
}
