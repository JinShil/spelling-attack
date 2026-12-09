interface LocalSpeech {
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
}

type VoiceReply = { id: number } & (LocalSpeech | { error: string })
type PendingRequest = { resolve: (audio: LocalSpeech) => void; reject: (error: Error) => void }

let worker: Worker | undefined
let nextId = 0
const pending = new Map<number, PendingRequest>()

function getWorker(): Worker {
  if (worker) return worker

  const created = new Worker(`${import.meta.env.BASE_URL}voice/flite-worker.js`, { name: 'Local English voice' })
  const reset = () => {
    if (worker !== created) return
    created.terminate()
    worker = undefined
    for (const request of pending.values()) request.reject(new Error('The local voice could not run.'))
    pending.clear()
  }
  created.onerror = reset
  created.onmessageerror = reset
  created.onmessage = ({ data }: MessageEvent<VoiceReply>) => {
    const request = pending.get(data.id)
    if (!request) return
    pending.delete(data.id)
    if ('error' in data) request.reject(new Error(data.error))
    else request.resolve({ samples: data.samples, sampleRate: data.sampleRate })
  }
  worker = created
  return created
}

/** Synthesize an English cue on-device. The worker and voice load on the first call. */
export async function synthesizeLocal(text: string): Promise<LocalSpeech> {
  if (!text.trim()) throw new Error('The local voice needs a word or sentence.')
  const activeWorker = getWorker()
  const id = ++nextId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    try {
      activeWorker.postMessage({ id, text })
    } catch (error) {
      pending.delete(id)
      reject(error)
    }
  })
}
