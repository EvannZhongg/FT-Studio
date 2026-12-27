import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_PENDING_RECORDS = 512

interface ScoringLogOptions {
  maxFileBytes?: number
  onError?: (error: unknown) => void
}

export class ScoringLog {
  readonly path: string
  private readonly directory: string
  private readonly runId = randomUUID()
  private readonly options: ScoringLogOptions
  private writes = Promise.resolve()
  private pending = 0
  private dropped = 0
  private size: number | undefined
  private closed = false
  private writeFailed = false

  constructor(dataRoot: string, options: ScoringLogOptions = {}) {
    this.directory = join(dataRoot, 'logs')
    this.path = join(this.directory, 'scoring.jsonl')
    this.options = options
  }

  write(
    level: 'info' | 'warn' | 'error',
    event: string,
    details: Record<string, unknown> = {}
  ): void {
    if (this.closed) return
    if (this.pending >= MAX_PENDING_RECORDS) {
      this.dropped += 1
      return
    }
    const line =
      JSON.stringify({
        timestamp: new Date().toISOString(),
        runId: this.runId,
        level,
        event,
        details,
        ...(this.dropped ? { droppedBefore: this.dropped } : {})
      }) + '\n'
    this.dropped = 0
    this.pending += 1
    this.writes = this.writes
      .then(() => this.append(line))
      .catch((error: unknown) => {
        this.size = undefined
        if (!this.writeFailed) this.options.onError?.(error)
        this.writeFailed = true
      })
      .finally(() => {
        this.pending -= 1
      })
  }

  async close(): Promise<void> {
    this.closed = true
    await this.writes
  }

  private async append(line: string): Promise<void> {
    const maxFileBytes = this.options.maxFileBytes ?? MAX_FILE_BYTES
    const lineBytes = Buffer.byteLength(line)
    if (lineBytes > maxFileBytes) return
    if (this.size === undefined) {
      await mkdir(this.directory, { recursive: true })
      this.size = await stat(this.path).then(
        ({ size }) => size,
        (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return 0
          throw error
        }
      )
    }
    if (this.size + lineBytes > maxFileBytes) {
      const previousPath = join(this.directory, 'scoring.previous.jsonl')
      await rm(previousPath, { force: true })
      await rename(this.path, previousPath)
      this.size = 0
    }
    await appendFile(this.path, line, 'utf8')
    this.size += lineBytes
    this.writeFailed = false
  }
}
