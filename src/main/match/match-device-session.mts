import { counterIdentity } from '../../shared/counter-identity.mts'
import type { DeviceRole, RefereeMode } from '../domain/scoring.mts'
import { MatchSessionError } from './match-session-error.mts'

const DEVICE_CONNECT_REQUEST_TIMEOUT_MS = 60_000

export interface MatchDeviceBinding {
  index: number
  mode: RefereeMode
  primaryDeviceId: string | null
  secondaryDeviceId: string | null
}

export interface MatchDeviceConnection {
  refereeIndex: number
  role: DeviceRole
  deviceId: string
}

export interface MatchDeviceConnectionRequest {
  connectionId: string
  deviceId: string
}

interface MatchDeviceSessionDependencies {
  requestWorker: (
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number
  ) => Promise<unknown>
}

export class MatchDeviceSession {
  private readonly dependencies: MatchDeviceSessionDependencies
  private connections = new Map<string, MatchDeviceConnection>()
  private sequence = 0
  private readonly staging = new Map<string, string>()

  constructor(dependencies: MatchDeviceSessionDependencies) {
    this.dependencies = dependencies
  }

  configure(bindings: MatchDeviceBinding[]): MatchDeviceConnectionRequest[] {
    this.connections.clear()
    for (const binding of bindings) {
      this.addConnection(binding.index, 'primary', binding.primaryDeviceId)
      if (binding.mode === 'DUAL') {
        this.addConnection(binding.index, 'secondary', binding.secondaryDeviceId)
      }
    }
    return this.connectionRequests()
  }

  clear(): void {
    this.connections.clear()
    this.staging.clear()
  }

  connectionFor(connectionId: string): MatchDeviceConnection | null {
    return this.connections.get(connectionId) ?? null
  }

  deviceId(index: number, role: DeviceRole): string | null {
    for (const connection of this.connections.values()) {
      if (connection.refereeIndex === index && connection.role === role) return connection.deviceId
    }
    return null
  }

  matchesBinding(binding: MatchDeviceBinding): boolean {
    return (
      this.deviceId(binding.index, 'primary') === binding.primaryDeviceId &&
      this.deviceId(binding.index, 'secondary') === binding.secondaryDeviceId
    )
  }

  invalidateStagedConnections(): void {
    this.staging.clear()
  }

  observeStagedStatus(connectionId: string, status: string): void {
    if (this.staging.has(connectionId)) this.staging.set(connectionId, status)
  }

  async disconnect(connectionId: string): Promise<void> {
    await this.dependencies.requestWorker('device.disconnect', { connectionId }, 5000)
  }

  // Existing counters keep their transport and readings. Only brand new connections
  // are initialized. The live routing table stays in use until SQLite commits.
  async replaceBindings(
    bindings: MatchDeviceBinding[],
    commit: (next: ReadonlyMap<string, MatchDeviceConnection>) => void,
    cleanupError: (id: string, error: unknown) => void
  ): Promise<void> {
    const byDevice = new Map(this.connectionRequests().map((r) => [r.deviceId, r.connectionId]))
    const existingCounters = new Set([...byDevice.keys()].map(counterIdentity))
    const next = new Map<string, MatchDeviceConnection>()
    const added: MatchDeviceConnectionRequest[] = []
    for (const { index, primaryDeviceId, secondaryDeviceId } of bindings) {
      for (const [role, deviceId] of [
        ['primary', primaryDeviceId],
        ['secondary', secondaryDeviceId]
      ] as const) {
        if (!deviceId) continue
        const existing = byDevice.get(deviceId)
        const id = existing ?? `${connectionKey(index, role)}-live-${++this.sequence}`
        next.set(id, { refereeIndex: index, role, deviceId })
        if (!existing) {
          added.push({ connectionId: id, deviceId })
          this.staging.set(id, 'pending')
        }
      }
    }
    const removed = [...this.connections.keys()].filter((id) => !next.has(id))
    let committed = false
    try {
      if (added.length) {
        const { connections } = await this.connectConfigured(added)
        for (const { connectionId, deviceId } of added) {
          const connected = connections.some(
            (item) =>
              isRecord(item) &&
              item.connectionId === connectionId &&
              item.deviceId === deviceId &&
              item.status === 'connected'
          )
          if (!connected)
            throw new MatchSessionError(
              'MATCH_DEVICE_CONNECTION_FAILED',
              'MATCH_DEVICE_CONNECTION_FAILED'
            )
        }
        await Promise.all(
          added.map(async ({ connectionId, deviceId }) => {
            if (existingCounters.has(counterIdentity(deviceId))) return
            const result = await this.dependencies.requestWorker(
              'device.reset',
              { connectionId },
              10000
            )
            if (!isRecord(result) || result.connectionId !== connectionId)
              throw new MatchSessionError('MATCH_DEVICE_RESET_FAILED', 'MATCH_DEVICE_RESET_FAILED')
          })
        )
        for (const { connectionId } of added) {
          const status = this.staging.get(connectionId)
          if (status !== 'pending' && status !== 'connected')
            throw new MatchSessionError(
              'MATCH_DEVICE_CONNECTION_FAILED',
              'MATCH_DEVICE_CONNECTION_FAILED'
            )
        }
      }
      commit(next)
      this.connections = next
      committed = true
    } finally {
      this.staging.clear()
      const obsolete = committed ? removed : added.map(({ connectionId }) => connectionId)
      await Promise.all(
        obsolete.map((id) => this.disconnect(id).catch((error) => cleanupError(id, error)))
      )
    }
  }

  connectionRequests(): MatchDeviceConnectionRequest[] {
    return [...this.connections].map(([connectionId, connection]) => ({
      connectionId,
      deviceId: connection.deviceId
    }))
  }

  async disconnectBeforeStart(): Promise<void> {
    await this.dependencies.requestWorker('device.disconnectAll')
  }

  async connectConfigured(
    requests: MatchDeviceConnectionRequest[] = this.connectionRequests(),
    retry = false
  ): Promise<{ connections: unknown[] }> {
    const result = await this.dependencies.requestWorker(
      'device.connectMany',
      retry ? { connections: requests, retry: true } : { connections: requests },
      DEVICE_CONNECT_REQUEST_TIMEOUT_MS
    )
    if (!isRecord(result) || !Array.isArray(result.connections)) {
      throw new MatchSessionError(
        'MATCH_DEVICE_RESPONSE_INVALID',
        'Device connection response is invalid'
      )
    }
    return { connections: result.connections }
  }

  resetAll(): Promise<unknown> {
    return this.dependencies.requestWorker('device.resetAll', {}, 10000)
  }

  async disconnectAfterCancelledStart(): Promise<void> {
    try {
      await this.dependencies.requestWorker('device.disconnectAll', {}, 5000)
    } catch {
      // The original start error remains authoritative.
    }
  }

  private addConnection(refereeIndex: number, role: DeviceRole, deviceId: string | null): void {
    if (!deviceId) return
    const connectionId = connectionKey(refereeIndex, role)
    this.connections.set(connectionId, { refereeIndex, role, deviceId })
  }
}

function connectionKey(refereeIndex: number, role: DeviceRole): string {
  return `match-ref-${refereeIndex}-${role}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
