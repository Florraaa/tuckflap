// Starts the built app with a throwaway profile. Dialogs are answered with `files` in order.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright'

export async function start(args = []) {
  const app = await _electron.launch({ ...(process.env.COMPOSER_APP && { executablePath: process.env.COMPOSER_APP }), args: [...(process.env.COMPOSER_APP ? [] : ['.']), `--user-data-dir=${mkdtempSync(join(tmpdir(), 'composer-'))}`, ...args], env: { ...process.env, COMPOSER_TEST: '1' } })
  const page = await app.firstWindow(), errors = []
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.waitForSelector('.app')
  const menu = id => app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send('menu', id), id)
  const answer = file => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }) }, file)
  const confirm = n => app.evaluate(({ dialog }, n) => { dialog.showMessageBox = async () => ({ response: n }) }, n)
  return { app, page, errors, menu, answer, confirm }
}
