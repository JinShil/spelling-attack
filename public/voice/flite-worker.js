// Original browser adapter for the upstream Flite WASI build. See NOTICE.txt.
let runtime

async function loadVoice() {
  const response = await fetch(new URL('flite-slt.wasm', self.location.href), { signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw new Error('The bundled English voice could not be loaded.')

  let api
  // Flite works entirely in memory. WASI errno 8 denotes a closed descriptor.
  const closed = () => 8
  const wasi = {
    fd_close: closed,
    fd_fdstat_get: closed,
    fd_prestat_get: closed,
    fd_prestat_dir_name: closed,
    fd_read: closed,
    fd_seek: closed,
    fd_write: closed,
    proc_exit() { throw new Error('The English voice stopped unexpectedly.') },
    random_get(pointer, length) {
      const bytes = new Uint8Array(api.memory.buffer, pointer, length)
      for (let offset = 0; offset < length; offset += 65536) {
        crypto.getRandomValues(bytes.subarray(offset, offset + 65536))
      }
      return 0
    },
  }
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), { wasi_snapshot_preview1: wasi })
  api = instance.exports
  api._initialize()
  api.flite_init()
  const voice = api.register_cmu_us_slt(0)
  if (!voice) throw new Error('The English voice could not start.')
  return { api, voice }
}

function synthesize({ api, voice }, text) {
  const normalized = text.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[‘’]/g, "'").replace(/[‐‑–—]/g, '-')
  const encoded = new TextEncoder().encode(normalized)
  const input = api.malloc(encoded.length + 1)
  if (!input) throw new Error('The voice ran out of memory.')

  let wave = 0
  try {
    const bytes = new Uint8Array(api.memory.buffer, input, encoded.length + 1)
    bytes.set(encoded)
    bytes[encoded.length] = 0
    wave = api.flite_text_to_wave(input, voice)
    if (!wave) throw new Error('The English voice could not pronounce this cue.')
    // flite/include/cst_wave.h: type pointer, rate, frame count, channels, sample pointer.
    const header = new DataView(api.memory.buffer, wave, 20)
    const sampleRate = header.getInt32(4, true)
    const count = header.getInt32(8, true)
    if (count <= 0 || sampleRate <= 0 || header.getInt32(12, true) !== 1) {
      throw new Error('The voice returned an empty or unsupported waveform.')
    }
    const pcm = new Int16Array(api.memory.buffer, header.getUint32(16, true), count)
    const samples = Float32Array.from(pcm, sample => sample / 32768)
    return { sampleRate, samples }
  } finally {
    if (wave) api.delete_wave(wave)
    api.free(input)
  }
}

self.onmessage = async ({ data: { id, text } }) => {
  try {
    runtime ??= loadVoice()
    const audio = synthesize(await runtime, text)
    self.postMessage({ id, ...audio }, [audio.samples.buffer])
  } catch (error) {
    runtime = undefined
    self.postMessage({ id, error: error instanceof Error ? error.message : 'The local voice could not play.' })
  }
}
