// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { FakeBridge } from './fake-bridge.mjs'
import { StudioStore } from '../../store.mjs'
import { ManualSteamService } from '../../manual-service.mjs'

export const APP = 100
export const OTHER_APP = 200

export async function setup(t, { bridgeOptions = {}, now } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-steam-p1-'))
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }) })
  const bridge = new FakeBridge(bridgeOptions)
  const clock = typeof now === 'function' ? now : () => Date.now()
  const store = new StudioStore({ dataDir: dir, now: () => new Date(clock()) })
  const service = new ManualSteamService({ bridge, store, now: clock })
  return { dir, bridge, store, service, clock }
}

export async function expectStudioError(promise, code, status) {
  await assert.rejects(promise, error => {
    assert.equal(error.code, code, `expected code ${code}, got ${error.code}: ${error.message}`)
    if (status !== undefined) assert.equal(error.status, status, `expected status ${status}, got ${error.status}`)
    return true
  })
}

/** Create a confirmation and return its token + preview; asserts success. */
export async function confirm(service, body) {
  const result = await service.createConfirmation(body)
  assert.match(result.confirmToken, /^[A-Za-z0-9_-]{43}$/)
  return result
}

export async function listFilesRecursive(dir) {
  const out = []
  async function walk(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else out.push(full)
    }
  }
  await walk(dir)
  return out
}

export const BASE_STATE = {
  100: [
    { id: 'ACH_ALPHA', name: 'Alpha', isAchieved: true, protected: false },
    { id: 'ACH_BRAVO', name: 'Bravo', isAchieved: false, protected: false },
    { id: 'ACH_CHARLIE', name: 'Charlie', isAchieved: false, protected: false },
    { id: 'ACH_DELTA', name: 'Delta', isAchieved: false, protected: true },
    { id: 'ACH_ECHO', name: 'Echo', isAchieved: true, protected: true },
    { id: 'ACH_ZULU', name: 'Zulu', isAchieved: false, protected: false },
  ],
  200: [
    { id: 'B1', name: 'Other One', isAchieved: true, protected: false },
    { id: 'B2', name: 'Other Two', isAchieved: false, protected: false },
  ],
}
