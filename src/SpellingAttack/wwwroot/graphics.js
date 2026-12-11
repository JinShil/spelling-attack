// The Canvas renderer stays available while the fleet loads and across WebGL context loss.
let canvas, fallback, driver, events, size, hardware = false;
const floats = bytes => new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
export const hasWebGL = () => hardware;

function select(enabled) {
    hardware = enabled;
    canvas.dataset.renderer = enabled ? "webgl2" : "software-3d";
    canvas.hidden = !enabled;
    fallback.canvas.hidden = enabled;
}

export function initGraphics() {
    canvas = document.getElementById("ships");
    fallback = document.getElementById("fallback").getContext("2d");
    events = new AbortController();
    const signal = events.signal;
    select(false);
    let gl;
    try {
        gl = canvas.getContext("webgl2", { alpha: true, antialias: devicePixelRatio < 2, depth: true, powerPreference: "high-performance" });
    } catch { return; }
    if (!gl) return;
    let loading = false, restoredWhileLoading = false;
    async function load() {
        loading = true;
        restoredWhileLoading = false;
        try {
            const module = await import("./flight-renderer.js");
            if (signal.aborted || gl.isContextLost()) return;
            const ready = await module.createFlightRenderer(canvas, gl, signal);
            if (signal.aborted) { ready.dispose(); return; }
            driver = ready;
            if (size) driver.resize(...size);
            select(!gl.isContextLost());
        } catch (error) {
            if (!signal.aborted) console.warn("Using the Canvas flight renderer.", error);
        } finally {
            loading = false;
            if (restoredWhileLoading && !driver && !signal.aborted && !gl.isContextLost()) void load();
        }
    }
    canvas.addEventListener("webglcontextlost", event => { event.preventDefault(); select(false); }, { signal });
    canvas.addEventListener("webglcontextrestored", () => {
        if (driver) select(true);
        else if (loading) restoredWhileLoading = true;
        else void load();
    }, { signal });
    void load();
}

export function resizeGraphics(width, height, ratio) {
    size = [width, height, ratio];
    fallback.canvas.width = Math.max(1, Math.round(width * ratio));
    fallback.canvas.height = Math.max(1, Math.round(height * ratio));
    fallback.setTransform(ratio, 0, 0, ratio, 0, 0);
    driver?.resize(width, height, ratio);
}

export function drawMeshes(focal, x, y, z, flying, age, reduced, poses, count, trails, trailCount) {
    if (hardware) driver.draw(focal, x, y, z, flying, age, reduced, floats(poses), count, floats(trails), trailCount);
}

const cssColor = value => "#" + (value | 0).toString(16).padStart(6, "0");

export function drawTriangles(bytes, count, trailBytes, trailCount) {
    const data = floats(bytes), ctx = fallback;
    ctx.clearRect(0, 0, size[0], size[1]);
    ctx.lineJoin = "round";
    ctx.lineWidth = .48;
    for (let i = 0; i < count * 7; i += 7) {
        ctx.fillStyle = ctx.strokeStyle = cssColor(data[i + 6]);
        ctx.beginPath();
        ctx.moveTo(data[i], data[i + 1]);
        ctx.lineTo(data[i + 2], data[i + 3]);
        ctx.lineTo(data[i + 4], data[i + 5]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    }
    const trails = floats(trailBytes);
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < trailCount * 9; i += 9) {
        ctx.strokeStyle = cssColor(trails[i + 6]);
        ctx.globalAlpha = trails[i + 7];
        ctx.lineWidth = trails[i + 8];
        ctx.beginPath();
        ctx.moveTo(trails[i], trails[i + 1]);
        ctx.lineTo(trails[i + 3], trails[i + 4]);
        ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
}

export function disposeGraphics() {
    events?.abort();
    driver?.dispose();
    driver = size = null;
    hardware = false;
}
