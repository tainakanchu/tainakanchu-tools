/**
 * 切り出しワーカーのクライアント側ラッパー。
 * React からは Promise だけ見えるようにして、postMessage の対応付けと
 * ワーカーの生き死にをここに閉じ込める。
 */
import type { FilterStats } from './timeline'
import type {
  LoadSummary,
  TrimOptions,
  TrimmerRequest,
  TrimmerResponse,
} from './trimmer.worker'

export type TrimResult = { blob: Blob; stats: FilterStats }

/** 後から来た要求に追い越された。画面には出さない */
export class SupersededError extends Error {
  constructor() {
    super('superseded')
    this.name = 'SupersededError'
  }
}

type Pending = {
  id: number
  resolve: (response: TrimmerResponse) => void
  reject: (error: Error) => void
}

export class TrimmerClient {
  private worker: Worker | null = null
  private pending: Pending | null = null
  private nextId = 0

  /** 前のファイルのメモリを手放すため、ワーカーごと作り直す */
  async load(file: File): Promise<LoadSummary> {
    this.dispose()
    this.worker = this.createWorker()
    const response = await this.send({
      type: 'load',
      id: ++this.nextId,
      file,
    })
    if (response.type !== 'loaded') throw new Error('処理に失敗しました')
    return response.summary
  }

  async trim(options: TrimOptions): Promise<TrimResult> {
    const response = await this.send({
      type: 'trim',
      id: ++this.nextId,
      options,
    })
    if (response.type !== 'trimmed') throw new Error('処理に失敗しました')
    return { blob: response.blob, stats: response.stats }
  }

  dispose(): void {
    this.worker?.terminate()
    this.worker = null
    this.settle()?.reject(new SupersededError())
  }

  private settle(): Pending | null {
    const { pending } = this
    this.pending = null
    return pending
  }

  private send(request: TrimmerRequest): Promise<TrimmerResponse> {
    const { worker } = this
    if (!worker) {
      return Promise.reject(new Error('もう一度ファイルを選んでください。'))
    }
    this.settle()?.reject(new SupersededError())
    return new Promise((resolve, reject) => {
      this.pending = { id: request.id, resolve, reject }
      worker.postMessage(request, [])
    })
  }

  private createWorker(): Worker {
    const worker = new Worker(new URL('./trimmer.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.addEventListener(
      'message',
      (event: MessageEvent<TrimmerResponse>) => {
        const response = event.data
        if (this.pending?.id !== response.id) return
        const pending = this.settle()
        if (response.type === 'error') {
          pending?.reject(new Error(response.message))
        } else {
          pending?.resolve(response)
        }
      },
    )
    // メモリ不足などでワーカーが落ちたときも、待っている側を必ず解放する
    const crash = () => {
      if (this.worker !== worker) return
      worker.terminate()
      this.worker = null
      this.settle()?.reject(
        new Error(
          '処理が途中で止まりました。ファイルが大きすぎる可能性があります。もう一度ファイルを選んでください。',
        ),
      )
    }
    worker.addEventListener('error', crash)
    worker.addEventListener('messageerror', crash)
    return worker
  }
}
