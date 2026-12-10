// C# supplies static mesh buffers, camera transforms and depth-sorted fallback triangles.
let canvas, fallback, gl, program, attributes, uniforms, events, hardware = false;
const meshes = [];
const floats = bytes => new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
export const hasWebGL = () => hardware;

function upload(mesh) {
    mesh.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.data, gl.STATIC_DRAW);
}

export function uploadMesh(bytes) {
    const mesh = { data: floats(bytes), buffer: null };
    meshes.push(mesh);
    if (hardware) upload(mesh);
}

export function initGraphics(vertex, fragment) {
    canvas = document.getElementById("ships");
    fallback = document.getElementById("fallback").getContext("2d");
    gl = canvas.getContext("webgl", { alpha: true, antialias: true, depth: true, powerPreference: "low-power" });
    function select(enabled) {
        hardware = enabled;
        canvas.dataset.renderer = enabled ? "webgl" : "software-3d";
        canvas.hidden = !enabled;
        fallback.canvas.hidden = enabled;
    }
    function connect() {
        if (!gl) { select(false); return; }
        program = gl.createProgram();
        for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, code);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
            gl.deleteShader(shader);
        }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { select(false); return; }
        gl.useProgram(program);
        attributes = ["aPosition", "aNormal", "aColor", "aGlow"].map(name => gl.getAttribLocation(program, name));
        attributes.forEach(i => gl.enableVertexAttribArray(i));
        uniforms = Object.fromEntries(["uBasis", "uAt", "uSize", "uLens", "uFlash"].map(name => [name, gl.getUniformLocation(program, name)]));
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        meshes.forEach(upload);
        select(true);
    }
    connect();
    events = new AbortController();
    canvas.addEventListener("webglcontextlost", event => { event.preventDefault(); select(false); }, { signal: events.signal });
    canvas.addEventListener("webglcontextrestored", connect, { signal: events.signal });
}

export function resizeGraphics(width, height, ratio) {
    for (const layer of [canvas, fallback.canvas]) {
        layer.width = Math.max(1, Math.round(width * ratio));
        layer.height = Math.max(1, Math.round(height * ratio));
    }
    fallback.setTransform(ratio, 0, 0, ratio, 0, 0);
}

export function drawMeshes(lensX, lensY, bytes, count) {
    const poses = floats(bytes);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(uniforms.uLens, lensX, lensY);
    for (let i = 0; i < count * 15; i += 15) {
        const mesh = meshes[poses[i]];
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
        attributes.forEach((a, j) => gl.vertexAttribPointer(a, j === 3 ? 1 : 3, gl.FLOAT, false, 40, j * 12));
        gl.uniform1f(uniforms.uSize, poses[i + 1]);
        gl.uniform1f(uniforms.uFlash, poses[i + 2]);
        gl.uniform3fv(uniforms.uAt, poses.subarray(i + 3, i + 6));
        gl.uniformMatrix3fv(uniforms.uBasis, false, poses.subarray(i + 6, i + 15));
        gl.drawArrays(gl.TRIANGLES, 0, mesh.data.length / 10);
    }
}

export function drawTriangles(bytes, count) {
    const data = floats(bytes), ctx = fallback;
    ctx.clearRect(0, 0, ctx.canvas.clientWidth, ctx.canvas.clientHeight);
    ctx.lineJoin = "round";
    ctx.lineWidth = .48;
    for (let i = 0; i < count * 7; i += 7) {
        ctx.fillStyle = ctx.strokeStyle = "#" + data[i + 6].toString(16).padStart(6, "0");
        ctx.beginPath();
        ctx.moveTo(data[i], data[i + 1]);
        ctx.lineTo(data[i + 2], data[i + 3]);
        ctx.lineTo(data[i + 4], data[i + 5]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    }
}

export function disposeGraphics() {
    if (gl && hardware) {
        meshes.forEach(mesh => gl.deleteBuffer(mesh.buffer));
        gl.deleteProgram(program);
    }
    events.abort();
    meshes.length = 0;
}
