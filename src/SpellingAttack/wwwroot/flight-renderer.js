import * as T from "./vendor/three.js";

const asset = path => new URL("./art/" + path, import.meta.url).href;
const hulls = ["kanara", "sinonatrix", "wave", "skipjack"];
// Model IDs 0–9 are shared with the flight scene. The three distant hulls follow the cockpit meshes.
const distantOffset = 9;

function rock(seed, surface) {
    const geometry = new T.SphereGeometry(1, 28, 18);
    const points = geometry.attributes.position, colors = [];
    for (let i = 0; i < points.count; i++) {
        const x = points.getX(i), y = points.getY(i), z = points.getZ(i);
        const ridge = Math.sin(x * 3.8 + seed) * Math.cos(z * 4.2 - y * 3.5 + seed);
        const radius = .93 + .17 * ridge + .047 * Math.sin(x * 9 + y * 8.1 + z * 7);
        points.setXYZ(i, (x + z * .09) * radius * 1.2, y * radius * .78, z * radius);
        const shade = .52 + (ridge + 1) * .12;
        colors.push(shade * 1.05, shade * .95, shade * .90);
    }
    geometry.computeVertexNormals();
    geometry.setAttribute("color", new T.BufferAttribute(new Float32Array(colors), 3));
    return new T.Mesh(geometry, new T.MeshStandardMaterial({
        map: surface, bumpMap: surface, bumpScale: .064, vertexColors: true, roughness: .94
    }));
}

function orbitalBackdrop(stars, surface, clouds) {
    const group = new T.Group();
    // Project the nebula onto the distant star sphere in the same opaque pass.
    const sky = new T.Mesh(new T.SphereGeometry(490, 48, 24), new T.ShaderMaterial({
        uniforms: { stars: { value: stars }, clouds: { value: clouds } }, side: T.BackSide, depthWrite: false,
        vertexShader: `varying vec2 starUV; varying vec3 cloudUV;
            void main() {
                starUV = uv;
                vec3 world = mat3(modelMatrix) * position;
                float w = -world.z;
                vec2 offset = 345.0 * world.xy - vec2(-35.0, -8.0) * w;
                vec2 plane = mat2(.9856, .1692, -.1692, .9856) * offset / vec2(620.0, 240.0);
                cloudUV = vec3(plane + .5*w, w);
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: `uniform sampler2D stars, clouds; varying vec2 starUV; varying vec3 cloudUV;
            void main() {
                vec3 color = texture2D(stars, starUV).rgb * vec3(.429, .509, .624);
                if (cloudUV.z > 0.0 && all(greaterThan(cloudUV.xy, vec2(0.0))) && all(lessThan(cloudUV.xy, vec2(cloudUV.z)))) {
                    vec2 tex = cloudUV.xy / cloudUV.z;
                    float top = .10 + .47 * tex.x;
                    vec2 p = vec2(.36 + .63*tex.x, 1.0 - mix(top, .99, 1.0-tex.y));
                    vec2 fade = smoothstep(vec2(0.0), vec2(.22), min(tex, 1.0-tex));
                    color += texture2D(clouds, p).rgb * (1.8 * fade.x * fade.y);
                }
                gl_FragColor = vec4(color, 1.0);
                #include <colorspace_fragment>
            }`
    }));
    sky.rotation.set(.12, 1.5, -.48);
    sky.renderOrder = 1;
    const shell = new T.SphereGeometry(50, 72, 40);
    const vertexShader = `
        varying vec2 tex;
        varying vec3 worldNormal, worldPosition;
        void main() {
            tex = uv;
            worldNormal = mat3(modelMatrix) * normal;
            worldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
            gl_Position = projectionMatrix * viewMatrix * vec4(worldPosition, 1.0);
        }`;
    const material = new T.ShaderMaterial({
        uniforms: { surface: { value: surface } }, vertexShader,
        fragmentShader: `
            uniform sampler2D surface;
            varying vec2 tex;
            varying vec3 worldNormal, worldPosition;
            void main() {
                vec3 n = normalize(worldNormal);
                vec3 eye = normalize(cameraPosition - worldPosition);
                float sun = dot(n, normalize(vec3(-0.89, 0.33, -0.37)));
                float rim = pow(1.0 - max(0.0, dot(n, eye)), 3.5);
                vec3 terrain = texture2D(surface, tex).rgb;
                vec3 dusk = vec3(0.007, 0.012, 0.026) + terrain * 0.047;
                vec3 lit = terrain * vec3(1.55, 1.05, 0.83) * max(sun, 0.0) * 1.85;
                vec3 air = mix(vec3(0.052, 0.087, 0.15), vec3(1.25, 0.48, 0.19), smoothstep(-0.2, 0.55, sun));
                gl_FragColor = vec4(dusk + lit + air * rim, 1.0);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
            }`
    });
    const planet = new T.Mesh(shell, material);
    planet.position.set(80, 50, -180);
    planet.rotation.z = -.26;
    const halo = new T.Mesh(shell, new T.ShaderMaterial({
        vertexShader, side: T.BackSide, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
        fragmentShader: `
            varying vec3 worldNormal, worldPosition;
            void main() {
                vec3 n = normalize(worldNormal);
                float edge = abs(dot(n, normalize(cameraPosition - worldPosition)));
                float sun = smoothstep(-0.3, 0.7, dot(n, normalize(vec3(-0.89, 0.33, -0.37))));
                gl_FragColor = vec4(mix(vec3(0.2,0.32,0.56), vec3(1.0,0.48,0.22), sun), exp(-edge * 22.0) * 0.65);
            }`
    }));
    halo.position.copy(planet.position);
    halo.scale.setScalar(1.015);
    group.add(sky, planet, halo);
    return { group, planet };
}

// All sparks and laser cores share one draw call. Camera-facing ribbons retain their world depth.
function ribbons() {
    const geometry = new T.BufferGeometry();
    const material = new T.ShaderMaterial({
        transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, blending: T.AdditiveBlending,
        vertexShader: `attribute vec4 tint; varying vec4 glow;
            void main() { glow = tint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec4 glow; void main() { gl_FragColor = glow; }`
    });
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    const a = new T.Vector3(), b = new T.Vector3(), mid = new T.Vector3(), side = new T.Vector3();
    const ends = [0, 0, 1, 0, 1, 1], signs = [-1, 1, 1, -1, 1, -1];
    let capacity = 0;
    function update(data, count, focal, forward) {
        if (count > capacity) {
            capacity = Math.max(count, capacity * 2, 96);
            geometry.dispose();
            geometry.setAttribute("position", new T.BufferAttribute(new Float32Array(capacity * 18), 3));
            geometry.setAttribute("tint", new T.BufferAttribute(new Float32Array(capacity * 24), 4));
        }
        geometry.setDrawRange(0, count * 6);
        if (!count) return;
        const positions = geometry.attributes.position, colors = geometry.attributes.tint;
        for (let j = 0; j < count; j++) {
            const i = j * 9;
            a.set(data[i], data[i+1], -data[i+2]);
            b.set(data[i+3], data[i+4], -data[i+5]);
            mid.addVectors(a, b).multiplyScalar(.5);
            side.subVectors(b, a).cross(mid).normalize().multiplyScalar(.5 * Math.max(data[i+8], .8 * mid.dot(forward) / focal));
            const color = data[i+6], r = (color >> 16 & 255) / 255, g = (color >> 8 & 255) / 255, blue = (color & 255) / 255;
            for (let k = 0; k < 6; k++) {
                const p = ends[k] ? b : a, s = signs[k], v = j * 6 + k;
                positions.setXYZ(v, p.x + side.x*s, p.y + side.y*s, p.z + side.z*s);
                colors.setXYZW(v, r, g, blue, data[i+7]);
            }
        }
        positions.needsUpdate = colors.needsUpdate = true;
    }
    return { mesh, update };
}

export async function createFlightRenderer(canvas, gl, signal) {
    const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true });
    renderer.setClearColor(0x02050c, 0);
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.13;
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, .10, 550);
    const templates = [], pools = [], textures = new Set();
    const used = new Uint16Array(distantOffset + hulls.length);
    const forward = new T.Vector3();
    const touchDisplay = matchMedia("(pointer: coarse)").matches;
    let width = 1, height = 1, previousFocal = -1, baseRatio = 1, resolution = 1;
    let previousDraw = 0, samples = 0, elapsed = 0, fastWindows = 0;
    function dispose() {
        const materials = new Set(), geometries = new Set();
        for (const root of [scene, ...templates]) root?.traverse(object => {
            if (object.geometry) geometries.add(object.geometry);
            if (object.material) for (const m of [].concat(object.material)) materials.add(m);
        });
        for (const m of materials) {
            for (const value of Object.values(m)) if (value?.isTexture) textures.add(value);
            m.dispose();
        }
        for (const geometry of geometries) geometry.dispose();
        for (const texture of textures) { texture.dispose(); texture.source.data?.close?.(); }
        renderer.dispose();
    }

    const loader = new T.GLTFLoader(), textureLoader = new T.TextureLoader();
    async function loadHull(name, index) {
        const url = asset("fleet/" + name + ".glb");
        const response = await fetch(url, {signal});
        if (!response.ok) throw new Error("Unable to load " + name + " (" + response.status + ")");
        const gltf = await loader.parseAsync(await response.arrayBuffer(), new URL(".", url).href);
        templates[index] = gltf.scene.getObjectByName("Exterior");
        if (!templates[index]) throw new Error("Missing exterior mesh for " + name);
        if (index === 0) {
            templates[8] = gltf.scene.getObjectByName("Foredeck");
            templates[9] = gltf.scene.getObjectByName("Gun");
            if (!templates[8] || !templates[9]) throw new Error("Missing Kestrel cockpit meshes");
        } else {
            const distant = gltf.scene.getObjectByName("Distant");
            if (!distant) throw new Error("Missing distant mesh for " + name);
            templates[distantOffset + index] = distant;
        }
    }
    async function loadMap(file) {
        const texture = await textureLoader.loadAsync(asset(file));
        texture.colorSpace = T.SRGBColorSpace;
        textures.add(texture);
        return texture;
    }

    const loads = await Promise.allSettled([...hulls.map(loadHull), loadMap("galaxy.jpg"), loadMap("mars.jpg"),
        loadMap("orbit.webp"), loadMap("rock.jpg")]);
    const failed = loads.find(result => result.status === "rejected");
    if (failed || signal.aborted) { dispose(); throw failed?.reason ?? new DOMException("Disposed", "AbortError"); }
    const backdrop = orbitalBackdrop(loads[4].value, loads[5].value, loads[6].value);
    const trails = ribbons();
    scene.add(backdrop.group, trails.mesh, new T.HemisphereLight(0xcce4ff, 0x8c7065, 1.65));
    const sun = new T.DirectionalLight(0xffe5cd, 2.9), rim = new T.DirectionalLight(0x85b6ff, 2.1);
    sun.position.set(-4, 6, 3);
    rim.position.set(4, 2, -5);
    scene.add(sun, rim);
    for (let i = 0; i < 4; i++) templates[4+i] = rock(i * 1.71, loads[7].value);
    for (let i = 0; i < templates.length; i++) pools[i] = [];

    function instance(kind, index) {
        if (pools[kind][index]) return pools[kind][index];
        const object = templates[kind].clone(true), lit = [];
        object.matrixAutoUpdate = false;
        if ((kind >= 1 && kind <= 3) || kind > distantOffset) object.traverse(node => {
            if (!node.isMesh) return;
            node.material = node.material.clone();
            lit.push(node.material);
        });
        scene.add(object);
        return pools[kind][index] = {object, lit};
    }

    function resize(w, h, ratio) {
        width = w;
        height = h;
        previousFocal = -1;
        baseRatio = ratio;
        previousDraw = samples = elapsed = fastWindows = 0;
        renderer.setPixelRatio(baseRatio * resolution);
        renderer.setSize(w, h, false);
    }
    function adaptResolution(reduced) {
        const now = performance.now(), interval = now - previousDraw;
        previousDraw = now;
        if (interval > 100) { samples = elapsed = 0; return; }
        elapsed += interval;
        if (++samples < 24) return;
        const average = elapsed / samples, budget = reduced || touchDisplay ? 33.33 : 16.67;
        samples = elapsed = 0;
        let next = resolution;
        if (average > budget * 1.28) {
            next = Math.max(.55, resolution * .82);
            fastWindows = 0;
        } else if (average < budget * 1.07 && ++fastWindows >= 10) {
            next = Math.min(1, resolution + .06);
            fastWindows = 0;
        }
        if (next !== resolution) {
            resolution = next;
            renderer.setPixelRatio(baseRatio * resolution);
        }
    }
    function draw(focal, x, y, z, flying, age, reduced, poses, count, effects, effectCount) {
        if (flying) adaptResolution(reduced);
        else if (resolution !== 1) {
            resolution = 1;
            renderer.setPixelRatio(baseRatio);
        }
        if (focal !== previousFocal) {
            camera.fov = 2 * Math.atan(height / (2 * focal)) * 180 / Math.PI;
            camera.aspect = width / height;
            camera.updateProjectionMatrix();
            previousFocal = focal;
        }
        forward.set(x, y, -z);
        camera.lookAt(forward);
        backdrop.group.visible = flying;
        backdrop.planet.rotation.y = 1.3 + age * .006;
        used.fill(0);
        for (let i = 0; i < count * 15; i += 15) {
            let kind = poses[i];
            const size = poses[i+1], flash = poses[i+2];
            if (kind >= 1 && kind <= 3) {
                const depth = poses[i+3]*x + poses[i+4]*y + poses[i+5]*z;
                if (2.85 * size * focal * baseRatio * resolution < 120 * depth) kind += distantOffset;
            }
            const { object, lit } = instance(kind, used[kind]++);
            // Reflect both the flight-space basis and local forward axis into glTF coordinates.
            object.matrix.set(
                poses[i+6]*size, poses[i+9]*size, -poses[i+12]*size, poses[i+3],
                poses[i+7]*size, poses[i+10]*size, -poses[i+13]*size, poses[i+4],
                -poses[i+8]*size, -poses[i+11]*size, poses[i+14]*size, -poses[i+5],
                0, 0, 0, 1);
            object.matrixWorldNeedsUpdate = true;
            object.visible = true;
            for (const m of lit) m.color.setRGB(1 + flash, 1 + 2.2*flash, 1 + 3*flash);
        }
        for (let k = 0; k < pools.length; k++)
            for (let n = used[k]; n < pools[k].length; n++) pools[k][n].object.visible = false;
        trails.update(effects, effectCount, focal, forward);
        renderer.render(scene, camera);
    }
    return { resize, draw, dispose };
}
