import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

// The print service and the Vite proxy share these locations, so both must run as the same Windows user.
export const servicePort = Number(process.env.KODAK_PRINT_PORT) || 17710
export const serviceHost = '127.0.0.1'

export function dataDirectory() {
  if (process.env.KODAK_PRINT_DATA?.trim()) return process.env.KODAK_PRINT_DATA.trim()
  const base = process.env.LOCALAPPDATA || join(homedir(), '.local', 'share')
  return join(base, 'KodakPhotoBooth', 'print-service')
}

export const tokenFile = () => join(dataDirectory(), 'service-token')

export function loadOperatorPins() {
  let local = {}
  try {
    local = parseEnv(readFileSync(new URL('../.env.local', import.meta.url), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  function configuredPin(name) {
    const value = (process.env[name] ?? local[name])?.trim()
    return /^[\x20-\x7e]{1,32}$/.test(value ?? '') ? value : null
  }
  const owner = configuredPin('KODAK_ADMIN_PIN')
  const staff = configuredPin('KODAK_STAFF_PIN')
  return owner === staff ? { owner: null, staff: null } : { owner, staff }
}
