import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright'
import { expect, type TestContext } from 'vitest'

export async function start({ onTestFinished }: TestContext, args: string[] = []) {
  const profile = mkdtempSync(join(tmpdir(), 'composer-'))
  const executablePath = process.env.COMPOSER_APP
  const errors: string[] = []
  const app = await _electron.launch({
    executablePath: executablePath || undefined,
    args: [...(executablePath ? [] : ['.']), `--user-data-dir=${profile}`, ...args],
    env: { ...process.env, COMPOSER_TEST: '1' },
  })
  onTestFinished(async () => {
    await app.close()
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    expect(errors).toEqual([])
  })

  const page = await app.firstWindow()
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.waitForSelector('.app')

  const menu = (id: string) => app.evaluate(({ BrowserWindow }, id) => {
    BrowserWindow.getAllWindows()[0].webContents.send('menu', id)
  }, id)
  const answer = (file: string) => app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })
  }, file)
  const confirm = (response: number) => app.evaluate(({ dialog }, response) => {
    dialog.showMessageBox = async () => ({ response, checkboxChecked: false })
  }, response)
  return { app, page, menu, answer, confirm }
}
