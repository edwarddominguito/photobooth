#!/usr/bin/env node
// Starts the local print service and the booth web server together. Pass --dev to use the Vite dev server.
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const dev = process.argv.includes('--dev')
const children = []

function start(name, args) {
  const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true })
  child.on('exit', code => {
    console.log(`[booth] ${name} exited with code ${code}.`)
    shutdown(code ?? 1)
  })
  children.push(child)
}

let stopping = false
function shutdown(code = 0) {
  if (stopping) return
  stopping = true
  for (const child of children) if (child.exitCode === null) child.kill()
  setTimeout(() => process.exit(code), 500)
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

start('print service', [join(root, 'print-service', 'server.js')])
start('booth web server', dev ? [vite, '--host', '127.0.0.1'] : [vite, 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'])
