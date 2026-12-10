import { hasWebGL, disposeGraphics } from "./graphics.js";
export { initGraphics, uploadMesh, resizeGraphics, drawMeshes, drawTriangles } from "./graphics.js";

let game, events, frame, composing = false;
let radio, context, effectsBus, voiceBus, detachVoice;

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
        effectsBus.connect(context.destination);
        try {
            voiceBus = context.createGain();
            context.createMediaElementSource(radio).connect(voiceBus).connect(context.destination);
        } catch { voiceBus = null; }
    }
    if (context.state !== "running") context.resume().catch(() => {});
}
export function setLevels(voice, effects) {
    radio.volume = voiceBus ? 1 : voice;
    voiceBus?.gain.setValueAtTime(voice, context.currentTime);
    effectsBus?.gain.setTargetAtTime(effects, context.currentTime, .025);
}
export function tone(frequency, endFrequency, delay, duration, sawtooth) {
    if (context?.state !== "running") return;
    const osc = context.createOscillator(), gain = context.createGain();
    const when = context.currentTime + delay;
    osc.type = sawtooth ? "sawtooth" : "triangle";
    osc.frequency.setValueAtTime(frequency, when);
    osc.frequency.exponentialRampToValueAtTime(endFrequency, when + duration);
    gain.gain.setValueAtTime(.001, when);
    gain.gain.exponentialRampToValueAtTime(.16, when + .008);
    gain.gain.exponentialRampToValueAtTime(.001, when + duration);
    osc.connect(gain).connect(effectsBus);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(when);
    osc.stop(when + duration + .015);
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
    context = voiceBus = effectsBus = null;
    disposeGraphics();
}
