import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { LocalDataManager } from '../src/main/persistence/local-data-manager.mts'
import { ScoringLog } from '../src/main/infrastructure/filesystem/scoring-log.mts'

function temporaryRoot() {
  return mkdtempSync(path.join(os.tmpdir(), 'ft-engine-local-data-'))
}

test('scoring diagnostics flush in order and retain one rotated file', async () => {
  const root = temporaryRoot()
  const log = new ScoringLog(root, { maxFileBytes: 500 })
  const contestantName = '选手'.repeat(25)
  try {
    log.write('info', 'match.entered', { contestantName })
    log.write('info', 'counter.reset_requested', { contestantName })
    log.write('warn', 'counter.reset_finished', { contestantName })
    await log.close()
    log.write('info', 'ignored_after_close')
    const previous = JSON.parse(
      readFileSync(path.join(root, 'logs', 'scoring.previous.jsonl'), 'utf8')
    )
    const latest = JSON.parse(readFileSync(log.path, 'utf8'))
    assert.equal(previous.event, 'counter.reset_requested')
    assert.equal(latest.event, 'counter.reset_finished')
    assert.equal(latest.details.contestantName, contestantName)
    assert.equal(latest.runId, previous.runId)
    assert.ok(Number.isFinite(Date.parse(latest.timestamp)))
  } finally {
    await log.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('owns one local database lifecycle', () => {
  const root = temporaryRoot()
  const localData = new LocalDataManager(root)
  try {
    assert.throws(() => localData.requireDatabase(), /DATABASE_NOT_READY/)
    const first = localData.openDatabase()
    assert.equal(localData.openDatabase(), first)
    assert.equal(localData.getDatabase(), first)
    assert.throws(() => localData.deleteFiles(), /DATABASE_STILL_OPEN/)
    localData.closeDatabase()
    assert.equal(localData.getDatabase(), null)
  } finally {
    localData.closeDatabase()
    rmSync(root, { recursive: true, force: true })
  }
})

test('rejects unsafe local data roots', () => {
  assert.throws(() => new LocalDataManager(''), /LOCAL_DATA_ROOT_INVALID/)
  assert.throws(
    () => new LocalDataManager(path.parse(path.resolve(os.tmpdir())).root),
    /LOCAL_DATA_ROOT_INVALID/
  )
})

test('deletes only bounded FT Engine local data targets', () => {
  const root = temporaryRoot()
  const localData = new LocalDataManager(root)
  try {
    for (const target of localData.dataTargets()) {
      if (path.extname(target)) {
        writeFileSync(target, 'data')
      } else {
        mkdirSync(target, { recursive: true })
        writeFileSync(path.join(target, 'entry'), 'data')
      }
    }

    const result = localData.deleteFiles()
    assert.deepEqual(result.failed, [])
    assert.deepEqual(result.deleted, localData.dataTargets())
    assert.equal(result.dataRoot, root)
    assert.equal(result.deleted.every((target) => !existsSync(target)), true)
    assert.equal(existsSync(root), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
