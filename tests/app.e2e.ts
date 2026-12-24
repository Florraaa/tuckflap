// Drives the real app. Needs a build first: npm run test:app does both.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument, PDFName, PDFRawStream, rgb } from 'pdf-lib'
import type { Page } from 'playwright'
import { expect, test } from 'vitest'
import { pt } from '../src/core/types'
// @ts-expect-error plain script
import { start } from './drive.mjs'

const dir = mkdtempSync(join(tmpdir(), 'composer-e2e-')), opts = { timeout: 40000 }
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/${name}.png` })
const side = (page: Page) => page.locator('aside').innerText()
const toast = (page: Page, text: RegExp) => page.locator('.toast', { hasText: text }).waitFor({ timeout: 8000 })
/** Screen position of a sheet coordinate */
const at = async (page: Page, x: number, y: number) => { const b = (await page.getByTestId('sheet').boundingBox())!, m = (await page.locator('.sheet2d svg > g').first().getAttribute('transform'))!.match(/-?[\d.]+(e-?\d+)?/g)!.map(Number); return [b.x + m[0] + x * m[2], b.y + m[1] - y * m[2]] as const }
const click = async (page: Page, x: number, y: number) => { const [a, b] = await at(page, x, y); await page.mouse.move(a, b); await page.mouse.click(a, b) }

test.concurrent('draw a box by hand, save, reopen', opts, async () => {
  const { app, page, errors, menu, answer } = await start()
  await page.click('text=Blank sheet')
  await page.keyboard.press('r'); await click(page, 40, 40); await page.mouse.move(...(await at(page, 90, 80))); await page.keyboard.type('120x60'); await page.keyboard.press('Enter')
  await page.keyboard.press('l'); await page.keyboard.press('2')
  for (const x of [70, 130]) { await click(page, x, 40); await click(page, x, 100); await page.keyboard.press('Escape') }
  expect(await side(page)).toContain('3 panels, 2 folds')
  await page.keyboard.press('v'); await click(page, 70, 60)
  await page.getByLabel('Fold angle').first().fill('45'); await page.keyboard.press('Enter')
  await page.locator('.tag', { hasText: '45°' }).waitFor()
  await menu('undo'); await page.locator('.tag').waitFor({ state: 'detached' }); await menu('redo'); await page.locator('.tag', { hasText: '45°' }).waitFor()
  // Stretch the right edge out by 20 mm
  await page.keyboard.press('Escape'); await page.keyboard.press('s')
  await page.mouse.move(...(await at(page, 150, 30))); await page.mouse.down(); await page.mouse.move(...(await at(page, 170, 110)), { steps: 4 }); await page.mouse.up()
  await page.getByLabel('Right').fill('20'); await page.keyboard.press('Enter'); await page.click('text=Move points')
  await page.keyboard.press('Escape'); await page.keyboard.press('b'); await click(page, 100, 70)
  await shot(page, 'drawn')
  const file = join(dir, 'drawn.pdf'); await answer(file); await menu('save'); await toast(page, /Saved drawn/)
  const before = (await side(page)).match(/Outside .*/)![0]
  expect((await PDFDocument.load(readFileSync(file))).getPageCount()).toBe(3)
  await menu('open'); await page.locator('text=Lines in this file').waitFor()
  expect((await side(page)).match(/Outside .*/)![0]).toBe(before)
  expect(await side(page)).toContain('panels, 2 folds')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('a template follows its numbers and exports 3D', opts, async () => {
  const { app, page, errors, menu, answer } = await start()
  // Describing a material leaves the New Box window and its numbers alone
  await page.locator('dialog.new').getByLabel('Height').fill('30'); await page.locator('dialog.new .pick select').selectOption('New material…'); await page.locator('.material').getByLabel('Name').fill('Microflute'); await page.click('text=Add material'); expect(await page.locator('dialog.new .pick select').inputValue()).toBe('Microflute'); await page.locator('dialog.new .pick select').selectOption('E-flute')
  await page.click('.cards >> text=Base and lid'); await page.getByLabel('Insert margin').fill('12'); await page.keyboard.press('Enter'); await page.click('text=Create box')
  await page.locator('text=Assembly').waitFor()
  expect(await side(page)).toContain('folds without colliding')
  await page.locator('aside').getByLabel('Width').first().fill('140'); await page.keyboard.press('Enter')
  expect(await side(page)).toContain('folds without colliding')
  await shot(page, 'lidbox')
  await page.getByLabel('Fold position').fill('3.6'); await page.waitForTimeout(200); await shot(page, 'lidbox-open')
  for (const kind of ['glb', 'obj', 'stl']) { await answer(join(dir, `box.${kind}`)); await menu(`export-${kind}`); await toast(page, new RegExp(`Exported box.${kind}`)) }
  const glb = readFileSync(join(dir, 'box.glb')); expect(glb.subarray(0, 4).toString()).toBe('glTF')
  const names = (JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString()).nodes as { name: string }[]).map(n => n.name); expect(names).toContain('Block'); expect(names.join()).toMatch(/Insert.*Lid/)
  expect(readFileSync(join(dir, 'box.stl')).readUInt32LE(80)).toBeGreaterThan(200)
  await answer(join(dir, 'lidbox.pdf')); await menu('save'); await toast(page, /Saved/)
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('follows changes another app saves, and protects unsaved work', opts, async () => {
  const draw = async (wall: number, artwork = false) => {
    const pdf = await PDFDocument.create({ updateMetadata: false }), p = pdf.addPage([600, 600]); pdf.setCreator('Adobe Illustrator')
    p.drawRectangle({ x: pt(20), y: pt(20), width: pt(80 + wall), height: pt(50), borderWidth: 1, borderColor: rgb(0, 0, 0) })
    p.drawLine({ start: { x: pt(100), y: pt(20) }, end: { x: pt(100), y: pt(70) }, dashArray: [9, 4], color: rgb(0, 0, 1) })
    if (artwork) p.drawLine({ start: { x: pt(60), y: pt(20) }, end: { x: pt(60), y: pt(70) }, color: rgb(1, 0, 1) })
    return pdf.save()
  }
  const file = join(dir, 'linked.pdf'); writeFileSync(file, await draw(30))
  const { app, page, errors, menu, answer, confirm } = await start([file])
  await page.locator('text=Watching file').waitFor()
  expect(await side(page)).toMatch(/Outside 80.8 × 50.0 × 30.8/)
  await page.waitForTimeout(1100); writeFileSync(file, await draw(45, true)); await toast(page, /Reloaded/)
  expect(await side(page)).toMatch(/Outside 80.8 × 50.0 × 45.8/); expect(await side(page)).toContain('not sure what some of these lines are')
  await page.locator('select.unsure').selectOption('mountain')
  await page.waitForFunction(() => document.querySelector('aside')!.textContent!.includes('3 panels, 2 folds'))
  await shot(page, 'styles')
  // Now there are unsaved edits, so an outside change must ask rather than overwrite
  await page.locator('aside').getByLabel('Lift').fill('1'); await page.keyboard.press('Enter')
  await page.waitForTimeout(1100); writeFileSync(file, await draw(60)); await page.locator('text=Keep mine').waitFor(); await page.click('text=Keep mine')
  expect(await side(page)).toContain('3 panels, 2 folds')
  // Saving over a file from another app asks first; Cancel leaves it alone
  const disk = readFileSync(file); await confirm(2); await menu('save'); await page.waitForTimeout(400); expect(readFileSync(file).equals(disk)).toBe(true)
  await confirm(0); await answer(join(dir, 'copy.pdf')); await menu('save'); await toast(page, /Saved copy/); expect(readFileSync(file).equals(disk)).toBe(true)
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('reads SVG, rejects nonsense, recovers lost work', opts, async () => {
  const { app, page, errors, menu, answer } = await start()
  const svg = join(dir, 'a.svg'); writeFileSync(svg, `<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 400 200"><style>.f{fill:none;stroke:#00f;stroke-dasharray:8 4}</style><g transform="translate(20 20)"><rect width="200" height="100" fill="none" stroke="#000"/><path class="f" d="M100 0v100"/></g><text x="110" y="75" font-size="10">30°</text><circle cx="60" cy="60" r="10" fill="none" stroke="black"/><defs><path d="M0 0h999" stroke="red"/></defs></svg>`)
  await page.click('dialog >> text=Blank sheet')
  await answer(svg); await menu('open'); await page.locator('.tag', { hasText: '30°' }).waitFor()
  expect(await side(page)).toContain('2 panels, 1 folds')
  // Two files opened at once: the last one asked for wins
  const [slow, quick] = ['examples/Mailer.pdf', svg]; await app.evaluate(({ BrowserWindow, app: a }: any, f: string[]) => { for (const x of f) a.emit('open-file', { preventDefault() {} }, x); void BrowserWindow }, [join(process.cwd(), slow), quick])
  await page.waitForTimeout(700); expect(await page.locator('.doc b').innerText()).toBe('a')
  const bad = join(dir, 'bad.pdf'); writeFileSync(bad, 'not a pdf'); await answer(bad); await menu('open'); await toast(page, /Could not open bad.pdf/)
  expect(await side(page)).toContain('2 panels, 1 folds')
  await menu('mirror-x'); await page.waitForTimeout(700); await page.reload(); await page.click('text=Recover'); await page.locator('.tag', { hasText: '30°' }).waitFor()
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('reinforce, seal, peel and tear a mailer, then resize, cut and reopen it', opts, async () => {
  const { app, page, errors, menu, answer } = await start(), aside = page.locator('aside')
  await page.click('text=Create box'); await page.waitForTimeout(300)
  await click(page, 90, 145); await page.waitForTimeout(100); await page.getByLabel('Name').fill('Lid'); await page.keyboard.press('Enter')
  await click(page, 80, -10); await page.getByLabel('Name').fill('Front'); await page.keyboard.press('Enter')
  const item = async (name: string, x: number, y: number) => { await page.keyboard.press('Escape'); await page.keyboard.press('a'); await page.locator('.palette button', { hasText: name }).click(); await click(page, x, y); await page.waitForTimeout(80) }
  await item('Reinforcing strip', 55, 150); await aside.getByLabel('Thickness', { exact: true }).fill('1'); await page.keyboard.press('Enter')
  await item('Seal over an edge', 55, -31)
  await item('Peeled area', 55, 60)
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  expect(await side(page)).toContain('The box follows these numbers'); expect(await side(page)).toMatch(/E-flute\s+60 × 12/)
  await shot(page, 'dressed')
  const n = Number(await page.getByLabel('Fold position').getAttribute('max')); expect(n).toBe(8)
  await page.getByLabel('Fold position').fill('6.5'); await page.waitForTimeout(200); await shot(page, 'sealing'); expect(await page.locator('.timeline output').innerText()).toContain('Apply sticker to Front')
  await page.getByLabel('Fold position').fill('8')
  await aside.getByLabel('Width').first().fill('140'); await page.keyboard.press('Enter'); await page.waitForTimeout(150)
  expect(await side(page)).toMatch(/Outside 151.0/); expect((await page.locator('.mark.name').allTextContents()).filter((t: string) => /Lid|Front/.test(t)).length).toBeGreaterThan(1)
  await menu('compare-now')
  // A tear strip and a notch change the board itself
  await item('Tear strip', 75, -16); await item('Thumb notch', 75, 80 + 32 + 33 + 80 + 20); await page.keyboard.press('Escape')
  expect(await side(page)).toContain('Against Mailer, as it was'); await page.waitForTimeout(100); expect(await page.getByLabel('Fold position').getAttribute('max')).toBe('9'); await page.getByLabel('Fold position').fill('8.6'); expect(await page.locator('.timeline output').innerText()).toBe('Tear off strip'); await shot(page, 'torn'); await page.getByLabel('Fold position').fill('8')
  for (const kind of ['dxf', 'svg']) { await answer(join(dir, `cut.${kind}`)); await menu(`export-${kind}`); await toast(page, new RegExp(`Exported cut.${kind}`)) }
  const before = (await side(page)).match(/Outside .*/)![0], text = await page.locator('.timeline').innerText()
  await answer(join(dir, 'dressed.pdf')); await menu('save'); await toast(page, /Saved dressed/)
  for (const f of ['dressed.pdf', 'cut.dxf', 'cut.svg']) {
    await answer(join(dir, f)); await menu('open'); await page.waitForFunction((n: string) => document.querySelector('.doc b')!.textContent === n, f.split('.')[0]); await page.waitForTimeout(200)
    expect([f, (await side(page)).match(/Outside .*/)![0], await page.locator('.timeline').innerText()]).toEqual([f, before, text])
  }
  // Own material, and something else packed beside the block
  await page.click('.cover, .sheet2d', { position: { x: 5, y: 5 } }); await aside.locator('.pick select').first().selectOption('New material…')
  await page.locator('.material').getByLabel('Name').fill('Honeycomb'); await page.locator('.material').getByLabel('Usual thickness').fill('2.5'); await page.locator('.material').getByLabel('Weight').fill('700'); await page.click('text=Add material'); await page.waitForTimeout(100)
  expect(await aside.getByLabel('Board thickness').inputValue()).toBe('2.5'); expect(await aside.locator('.pick select').first().inputValue()).toBe('Honeycomb')
  await page.click('text=Export'); await page.locator('#exports').waitFor(); await shot(page, 'menu')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('the fold plays every time it is asked to, and carries on the way it was going', opts, async () => {
  const { app, page, errors } = await start()
  await page.click('text=Create box'); await page.waitForTimeout(300)
  const r = await page.evaluate(async () => {
    const slider = () => document.querySelector<HTMLInputElement>('[aria-label="Fold position"]')!, play = () => document.querySelector<HTMLButtonElement>('.play')!, wait = (ms: number) => new Promise(r => setTimeout(r, ms))
    const put = (v: number) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider(), v); slider().dispatchEvent(new Event('input', { bubbles: true })) }
    let dead = 0
    // Presses land at any moment within a frame, so the frame's own timestamp is often older than the press
    for (let i = 0; i < 24; i++) { const from = i % 2 ? 6 : 0; put(from); await wait(20 + i * 0.7); play().click(); await wait(90); if (+slider().value === from) dead++; play().click() }
    put(6); play().click(); await wait(300); play().click(); await wait(50); const paused = +slider().value; play().click(); await wait(300); play().click()
    return { dead, paused, later: +slider().value }
  })
  expect(r.dead).toBe(0); expect(r.paused).toBeLessThan(6); expect(r.later).toBeLessThan(r.paused)
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('controls keep their own keys, and Space still pans', opts, async () => {
  const { app, page, errors } = await start(), slider = page.getByLabel('Fold position'), tool = () => page.locator('.tools .on').getAttribute('aria-label'), view = () => page.locator('.sheet2d svg > g').first().getAttribute('transform')
  await page.click('text=Create box'); await page.waitForTimeout(200)
  await slider.focus(); await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight'); expect(await slider.inputValue()).toBe('1'); await page.keyboard.press('ArrowLeft'); expect(await slider.inputValue()).toBe('0'); await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Shift+Tab'); await page.keyboard.press(' '); await page.getByLabel('Pause').waitFor(); await page.waitForTimeout(150); await page.keyboard.press(' '); expect(Number(await slider.inputValue())).toBeGreaterThan(1)
  await page.locator('aside .pick select').first().focus(); await page.keyboard.press('b'); expect(await tool()).toBe('Select')
  // A tool picked with the mouse has focus too, but Space belongs to the sheet
  await page.click('[aria-label="Line"]'); const was = await view(), [x, y] = await at(page, 50, 50); await page.keyboard.down(' '); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 80, y + 30, { steps: 3 }); await page.mouse.up(); await page.keyboard.up(' ')
  expect(await view()).not.toBe(was); expect(await tool()).toBe('Line')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('undo gives the template back', opts, async () => {
  const { app, page, errors, menu } = await start(), aside = page.locator('aside'), width = aside.getByLabel('Width').first()
  await page.click('text=Create box'); await page.waitForTimeout(200)
  await width.fill('140'); await page.keyboard.press('Enter'); await menu('undo'); await page.waitForTimeout(100)
  expect(await side(page)).toContain('The box follows these numbers'); expect(await width.inputValue()).toBe('100')
  await menu('redo'); await page.waitForTimeout(100); expect(await width.inputValue()).toBe('140'); await menu('undo'); await page.waitForTimeout(100)
  await width.fill('120'); await page.keyboard.press('Enter'); await page.waitForTimeout(100); expect(await side(page)).toContain('The box follows these numbers')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('a closed box stays closed when its file gains folds', opts, async () => {
  const { app, page, errors, menu, answer } = await start(), slider = page.getByLabel('Fold position')
  await page.click('dialog >> text=Blank sheet')
  const draw = (folds: number) => writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" width="300mm" height="100mm" viewBox="0 0 300 100"><g fill="none"><rect width="200" height="50" x="10" y="10" stroke="#000"/>${Array.from({ length: folds }, (_, i) => `<path d="M${160 - i * 30} 10v50" stroke="#00f" stroke-dasharray="3 1.5"/>`).join('')}</g></svg>`)
  const file = join(dir, 'grows.svg'); draw(1); await answer(file); await menu('open'); await page.locator('text=Watching file').waitFor()
  await page.waitForTimeout(1100); draw(3); await toast(page, /Reloaded/); expect(await slider.getAttribute('max')).toBe('3'); expect(await slider.inputValue()).toBe('3')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('answers about another house style leave the app’s own files alone', opts, async () => {
  const { app, page, errors, menu, answer } = await start(), house = join(dir, 'house.svg'), own = join(process.cwd(), 'examples/Tray.pdf')
  writeFileSync(house, '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100"><g fill="none"><rect x="10" y="10" width="120" height="50" stroke="#f00"/><path d="M60 10v50" stroke="#000"/></g></svg>')
  await page.click('dialog >> text=Blank sheet'); await answer(house); await menu('open'); await page.locator('text=Lines in this file').waitFor()
  await page.getByLabel('Meaning of #ff0000 line').selectOption('cut'); await page.getByLabel('Meaning of #000000 line').selectOption('valley'); expect(await side(page)).toContain('2 panels, 1 folds')
  await answer(join(dir, 'house.pdf')); await menu('save'); await toast(page, /Saved house/)
  // One more answer after saving keeps the earlier ones
  await page.getByLabel('Meaning of #000000 line').selectOption('mountain'); await page.waitForTimeout(100); expect(await page.getByLabel('Meaning of #ff0000 line').inputValue()).toBe('cut'); expect(await side(page)).toContain('2 panels, 1 folds'); await page.getByLabel('Meaning of #000000 line').selectOption('valley'); await menu('save'); await toast(page, /Saved house/); await page.waitForTimeout(300)
  for (const f of [join(dir, 'house.pdf'), own]) { await answer(f); await menu('open'); await page.waitForTimeout(500); expect(await page.getByLabel('Meaning of #000000 line').inputValue()).toBe('cut'); expect(await side(page)).not.toContain('edge to edge') }
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('the chosen material survives a blank sheet and a file that names none', opts, async () => {
  const { app, page, errors, menu, answer } = await start(), pick = page.locator('aside .pick select').first()
  await page.locator('dialog.new .pick select').selectOption('Greyboard'); await page.click('dialog >> text=Blank sheet'); expect(await pick.inputValue()).toBe('Greyboard')
  const f = join(dir, 'bare.svg'); writeFileSync(f, '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50"><rect width="100" height="50" fill="none" stroke="#000"/></svg>'); await answer(f); await menu('open'); await page.locator('text=Watching file').waitFor()
  expect(await pick.inputValue()).toBe('Greyboard'); expect(await page.getByLabel('Board thickness').inputValue()).toBe('2')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('saving never replaces another app’s version unasked, or claims a file it could not write', opts, async () => {
  const { app, page, errors, menu, answer, confirm } = await start(), file = join(dir, 'shared.pdf'), title = () => page.locator('.doc b').innerText()
  await page.click('text=Create box'); await answer(file); await menu('save'); await toast(page, /Saved shared/); await page.locator('text=Watching file').waitFor()
  await answer('/nonexistent-dir/other.pdf'); await menu('save-as'); await toast(page, /Could not save/); expect(await title()).toBe('shared')
  // A change on disk leaves the New Box window and its numbers alone
  await menu('new'); await page.locator('dialog.new').getByLabel('Height').fill('77'); await page.waitForTimeout(1600); const pdf = await PDFDocument.load(readFileSync(file)); pdf.setCreator('Adobe Illustrator'); writeFileSync(file, await pdf.save()); await toast(page, /Reloaded/)
  expect(await page.locator('dialog.new').getByLabel('Height').inputValue()).toBe('77'); await page.click('dialog >> text=Cancel')
  await answer(join(dir, 'shared2.pdf')); await menu('save-as'); await toast(page, /Saved shared2/); await menu('mirror-x'); await page.waitForTimeout(1600)
  const theirs = Buffer.from(await pdf.save()); writeFileSync(join(dir, 'shared2.pdf'), theirs); await page.locator('text=Keep mine').waitFor(); await confirm(2); await menu('save'); await page.waitForTimeout(400); expect(readFileSync(join(dir, 'shared2.pdf')).equals(theirs)).toBe(true)
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('lost work is offered before a file replaces it, and comes back whole', opts, async () => {
  const { app, page, errors, menu, answer, confirm } = await start(), lines = () => page.locator('.seg').count()
  await page.click('text=Create box'); await menu('mirror-x'); await page.waitForTimeout(600); const n = await lines()
  await page.reload(); await page.locator('text=Recover').waitFor(); await confirm(2); await answer(join(process.cwd(), 'examples/Tray.pdf')); await menu('open'); await page.waitForTimeout(300); expect(await page.locator('.doc b').innerText()).toBe('Untitled box')
  await confirm(0); await menu('open'); await page.waitForFunction((n: number) => document.querySelectorAll('.seg').length === n, n)
  // New lines must not share ids with recovered ones
  await page.keyboard.press('a'); await page.locator('.palette button', { hasText: 'Reinforcing strip' }).click(); await click(page, 55, 60); expect(await lines()).toBe(n + 4); await page.keyboard.press('Backspace'); expect(await lines()).toBe(n)
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('SVG units, hidden layers, Inkscape layer names and clones', opts, async () => {
  const { app, page, errors, menu, answer } = await start(); await page.click('dialog >> text=Blank sheet')
  const edge = '<rect width="100" height="50" stroke="#000"/>', fold = '<path d="M50 0v50" stroke="#00f" stroke-dasharray="3 1.5"/>', size = /Outside 50.8 × 50.0 × 50.8/
  const all: [string, string, RegExp][] = [
    ['px', edge + fold, size], ['hidden', `${edge}${fold}<g style="display:none"><path d="M20 0v50" stroke="#00f" stroke-dasharray="3 1.5"/><text x="48" y="20" font-size="4">30°</text></g><g visibility="hidden"><path d="M30 0v50" stroke="#000"/></g>`, size],
    ['inkscape', `${edge}<g xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" id="layer1" inkscape:label="Valley"><g id="g12"><path d="M50 0v50" stroke="#000"/></g></g><g id="layer2" inkscape:label="Guides" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"><path d="M20 0v50" stroke="#000"/></g>`, size],
    ['clone', `<defs><g id="half"><path d="M0 0H50M0 50H50" stroke="#000"/></g></defs><use href="#half"/><use href="#half" x="50"/><path d="M0 0V50M100 0V50" stroke="#000"/>${fold}`, size], ['cloned layer', `${edge}<defs><g id="Valley"><path d="M50 0v50" stroke="#000"/></g></defs><use href="#Valley"/>`, size]]
  for (const [name, body, want] of all) { const f = join(dir, `${name}.svg`); writeFileSync(f, `<svg xmlns="http://www.w3.org/2000/svg" width="377.953px" height="188.976" viewBox="0 0 100 50"><g fill="none">${body}</g></svg>`); await answer(f); await menu('open'); await page.waitForFunction((n: string) => document.querySelector('.doc b')!.textContent === n, name); await page.waitForTimeout(100); expect([name, await side(page)]).toEqual([name, expect.stringMatching(want)]) }
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('a number being typed is kept by Save and by a drag, and dropped by Escape', opts, async () => {
  const { app, page, errors, menu, answer } = await start(), board = page.getByLabel('Board thickness'), length = page.getByLabel('Length', { exact: true })
  await page.click('dialog >> text=Blank sheet'); await page.keyboard.press('r'); await click(page, 40, 40); await page.mouse.move(...(await at(page, 90, 80))); await page.keyboard.type('120x60'); await page.keyboard.press('Enter')
  await page.keyboard.press('l'); await page.keyboard.press('2'); await click(page, 100, 40); await click(page, 100, 100); await page.keyboard.press('Escape'); await page.keyboard.press('v')
  await click(page, 100, 60); await length.fill('33'); await page.keyboard.press('Escape'); expect(await length.inputValue()).toBe('60')
  await page.getByLabel('Fold angle').first().fill('45'); const [x, y] = await at(page, 160, 63); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(...(await at(page, 170, 63)), { steps: 4 }); await page.mouse.up(); await page.locator('.tag', { hasText: '45°' }).waitFor()
  await page.keyboard.press('Escape'); await board.fill('2.7'); await answer(join(dir, 'typing.pdf')); await menu('save'); await toast(page, /Saved typing/); await menu('open'); await page.locator('text=Lines in this file').waitFor(); expect(await board.inputValue()).toBe('2.7')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('drags and typed lengths stay straight', opts, async () => {
  const { app, page, errors, menu } = await start(), path = async (n: number) => (await page.locator('.seg .ink').nth(n).getAttribute('d'))!.match(/-?[\d.]+/g)!.map(Number)
  await page.click('dialog >> text=Blank sheet'); await page.keyboard.press('r'); await click(page, 40, 40); await page.mouse.move(...(await at(page, 90, 80))); await page.keyboard.type('103,5x83,5'); await page.keyboard.press('Enter'); expect(await path(1)).toEqual([143.5, 40, 143.5, 123.5])
  await page.keyboard.press('l'); await click(page, 143.5, 40); await page.mouse.move(...(await at(page, 143.9, 15))); await page.keyboard.type('31,75'); await page.keyboard.press('Enter'); expect(await path(4)).toEqual([143.5, 40, 143.5, 8.25]); await page.keyboard.press('Escape')
  await click(page, 20, 20); await page.mouse.move(...(await at(page, 120, 28))); await page.keyboard.type('100'); await page.keyboard.press('Enter'); expect((await path(5))[3]).toBeGreaterThan(27); await page.keyboard.press('Escape'); await menu('undo'); await page.waitForFunction(() => document.querySelectorAll('.sheet2d .seg').length === 5) // a slope that shows is kept
  await page.keyboard.press('v'); await page.mouse.move(...(await at(page, 143.5, 20.4))); await page.mouse.down(); await page.mouse.move(...(await at(page, 153.5, 20.4)), { steps: 4 }); await page.mouse.up(); expect(await path(4)).toEqual([153.5, 40, 153.5, 8.25])
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('one slider drag is one undo, and pastes step along', opts, async () => {
  const { app, page, errors, menu } = await start(), slider = page.locator('aside input[type=range]'), ink = () => page.locator('.seg .ink').evaluateAll((e: Element[]) => e.map(x => x.getAttribute('d')))
  await page.click('dialog >> text=Blank sheet'); await page.keyboard.press('r'); await click(page, 40, 40); await page.mouse.move(...(await at(page, 90, 80))); await page.keyboard.type('120x60'); await page.keyboard.press('Enter')
  await page.keyboard.press('l'); await page.keyboard.press('2'); await click(page, 100, 40); await click(page, 100, 100); await page.keyboard.press('Escape'); await page.keyboard.press('v'); await click(page, 100, 60)
  const b = (await slider.boundingBox())!, y = b.y + b.height / 2; await page.mouse.move(b.x + b.width / 2, y); await page.mouse.down(); await page.mouse.move(b.x + b.width - 9, y, { steps: 8 }); await page.mouse.up(); expect(Number(await slider.inputValue())).toBeGreaterThan(150)
  await menu('undo'); await page.waitForTimeout(100); expect(await page.locator('.tag').count()).toBe(0); await click(page, 100, 60); expect(await slider.inputValue()).toBe('90')
  // A number still being typed is its own step, taken before the slider moves
  await page.getByLabel('Fold angle').first().fill('30'); await page.mouse.click(b.x + b.width - 9, y); expect(await slider.inputValue()).not.toBe('30'); await menu('undo'); await page.waitForTimeout(100); await click(page, 100, 60); expect(await slider.inputValue()).toBe('30'); await menu('undo'); await page.waitForTimeout(100); await click(page, 100, 60); expect(await slider.inputValue()).toBe('90')
  await menu('copy'); await page.keyboard.press('s'); await page.mouse.move(...(await at(page, 150, 30))); await page.mouse.down(); await page.mouse.move(...(await at(page, 170, 110)), { steps: 4 }); await page.mouse.up()
  await menu('paste'); await menu('paste'); await page.waitForTimeout(100); expect((await ink()).slice(-2)).toEqual(['M105,35L105,95', 'M110,30L110,90'])
  await page.keyboard.press('ArrowRight'); expect((await ink()).slice(-1)).toEqual(['M111,30L111,90']); expect((await ink())[1]).toBe('M160,40L160,100')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('windows shield the drawing, and line meanings outlast a new block size', opts, async () => {
  const { app, page, errors, menu, answer } = await start(), f = join(dir, 'pink.svg'), count = () => page.locator('.seg').count()
  await page.click('text=Create box'); const n = await count(); await menu('select-all'); await menu('new'); await page.locator('dialog.new .cards button').first().focus(); await menu('cut'); await page.click('dialog >> text=Cancel'); expect(await count()).toBe(n)
  writeFileSync(f, '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50"><g fill="none"><rect width="100" height="50" stroke="#000"/><path d="M50 0v50" stroke="#f0f"/></g></svg>')
  await app.evaluate(({ dialog }: any) => { dialog.showMessageBox = async () => ({ response: 0 }) }); await answer(f); await menu('open'); await page.locator('select.unsure').waitFor()
  await page.locator('aside').getByLabel('Height').first().fill('12'); await page.keyboard.press('Enter'); await page.locator('select.unsure').selectOption('valley'); await page.waitForTimeout(100)
  expect(await side(page)).toContain('2 panels, 1 folds'); expect(await page.locator('aside').getByLabel('Height').first().inputValue()).toBe('12')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('PDF pictures show the box, not the selection or X-ray', opts, async () => {
  const { app, page, errors, menu, answer } = await start(), save = async (name: string) => { await answer(join(dir, name)); await menu('save-as'); await toast(page, new RegExp(`Saved ${name}`)); const pdf = await PDFDocument.load(readFileSync(join(dir, name))); return pdf.context.enumerateIndirectObjects().map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream && String(o.dict.get(PDFName.of('Subtype'))) === '/Image').map(o => o.getContentsSize()) }
  await page.click('text=Create box'); const plain = await save('plain.pdf'); expect(plain.length).toBeGreaterThan(5)
  await click(page, 30, 50); await page.getByText('Reinforce panel').waitFor(); await page.getByText('X-ray').click(); expect(await save('picked.pdf')).toEqual(plain)
  expect(await page.getByText('X-ray').getAttribute('aria-pressed')).toBe('true'); expect(errors).toEqual([]); await app.close()
})

test.concurrent('a lidded box from one base panel, without a sum', opts, async () => {
  const { app, page, errors, menu, answer } = await start()
  await page.click('text=Draw from a base panel'); await page.click('text=Add 4 walls'); await page.waitForTimeout(150); expect(await side(page)).toContain('5 panels, 4 folds'); expect(await side(page)).toMatch(/left\s+1.0 mm/i)
  await page.keyboard.press('v'); await click(page, 51, 83.5 + 31.75); await page.getByText('Fold on another panel').waitFor(); expect(await page.getByLabel('Length from fold').inputValue()).toBe('84.25'); await page.click('text=Add panel'); await page.waitForTimeout(150)
  expect(await side(page)).toContain('6 panels, 5 folds'); expect(await side(page)).toContain('folds without colliding'); await page.keyboard.press('Escape'); await shot(page, 'grown')
  await answer(join(dir, 'grown.pdf')); await menu('save'); await toast(page, /Saved grown/); await menu('open'); await page.locator('text=Lines in this file').waitFor(); expect(await side(page)).toContain('6 panels, 5 folds')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('a block that does not fit says how much to change', opts, async () => {
  const { app, page, errors } = await start(), aside = page.locator('aside')
  await page.click('text=Draw from a base panel'); await page.click('text=Add 4 walls'); await page.waitForTimeout(100); await page.mouse.move(...(await at(page, 30, 20))); expect(await page.locator('.corner').innerText()).toContain('103.5 × 83.5 mm, 102.0 × 82.0 between its walls')
  await aside.getByLabel('Width').first().fill('105'); await page.keyboard.press('Enter'); expect(await side(page)).toContain('5 mm wider for 1 mm on each side')
  await aside.getByLabel('Width').first().fill('90'); await page.keyboard.press('Enter'); await aside.getByLabel('Shift X').fill('8'); await page.keyboard.press('Enter'); await page.click('text=Move it'); expect(await aside.getByLabel('Shift X').inputValue()).toBe('0'); expect(await side(page)).toContain('folds without colliding')
  expect(errors).toEqual([]); await app.close()
})

const pickBoard = (page: Page, name: string) => page.locator('aside .pick select').filter({ hasText: 'E-flute' }).first().selectOption(name)
const cutWindow = async (page: Page) => { await page.keyboard.press('a'); await page.locator('.palette button', { hasText: 'Window' }).click(); await click(page, 53, 160) }

test.concurrent('a board changed after a window is cut is called out, and Undo brings the numbers back', opts, async () => {
  const { app, page, errors } = await start()
  await page.click('text=Create box'); await page.locator('.status.ok').waitFor()
  await cutWindow(page); await toast(page, /no longer resizes/)
  await pickBoard(page, 'B-flute'); expect(await side(page)).toContain('Drawn for 1.5 mm board. Slots and folds have not changed for 3 mm'); expect(await side(page)).not.toContain('folds without colliding'); await page.locator('.status.bad').waitFor()
  await page.click('text=Back to 1.5 mm'); expect(await side(page)).toContain('folds without colliding')
  await page.keyboard.press('Escape'); await cutWindow(page);
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('a saved box still follows its numbers when it is opened again', opts, async () => {
  const { app, page, errors, menu, answer } = await start(), file = join(dir, 'again.pdf'), aside = page.locator('aside')
  await page.locator('.cards button', { hasText: 'Base and lid' }).click(); await page.click('text=Create box'); await aside.getByLabel('Space each side').fill('1.5'); await page.keyboard.press('Enter'); await aside.getByLabel('Padding under product').fill('5'); await page.keyboard.press('Enter')
  await answer(file); await menu('save'); await toast(page, /Saved again/); await menu('open'); await page.locator('text=Lines in this file').waitFor()
  expect(await aside.getByLabel('Space each side').inputValue()).toBe('1.5'); expect(await aside.getByLabel('Padding under product').inputValue()).toBe('5')
  await aside.getByLabel('Height').first().fill('60'); await page.keyboard.press('Enter'); expect(await side(page)).toContain('folds without colliding')
  // Changed by hand: it says so instead of pretending
  await page.keyboard.press('Escape'); await cutWindow(page); await menu('save'); await toast(page, /Saved again/); await menu('open'); await page.waitForTimeout(600); expect(await aside.getByLabel('Space each side').count()).toBe(0)
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('hiding the product does not hide that it is too big, and saving mentions it', opts, async () => {
  const { app, page, errors, menu, answer } = await start(), aside = page.locator('aside')
  await page.click('text=Draw from a base panel'); await page.click('text=Add 4 walls'); await aside.getByLabel('Height').first().fill('60'); await page.keyboard.press('Enter')
  await aside.getByLabel('Width').first().fill('140'); await page.keyboard.press('Enter'); await page.locator('.stage-top button', { hasText: 'Block' }).click()
  expect(await side(page)).toContain('The product runs into'); await answer(join(dir, 'toobig.pdf')); await menu('save'); await toast(page, /Check still shows \d problem/)
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('another box type keeps the numbers, and Undo goes back', opts, async () => {
  const { app, page, errors, menu } = await start(), aside = page.locator('aside')
  await page.locator('dialog.new').getByLabel('Height').fill('42'); await page.keyboard.press('Enter'); await page.click('text=Create box')
  for (const [id, name] of [['lidbox', 'Base and lid'], ['rte', 'Tuck carton, reverse'], ['sleeve', 'Sleeve']]) { await aside.getByLabel('Box type').selectOption(id); await page.locator('aside h2', { hasText: name }).waitFor(); expect(await aside.getByLabel('Height').first().inputValue()).toBe('42') }
  for (let i = 0; i < 3; i++) await menu('undo'); await page.locator('aside h2', { hasText: 'Mailer' }).waitFor(); expect(await page.locator('header b').innerText()).toBe('Mailer')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('an edge takes its neighbours along, Option leaves a copy, and a double-click takes the outline', opts, async () => {
  const { app, page, errors, menu } = await start(), count = () => page.locator('.sheet2d .seg').count()
  const drag = async (a: readonly [number, number], b: readonly [number, number], key?: string) => { await page.mouse.move(...a); await page.mouse.down(); if (key) await page.keyboard.down(key); await page.mouse.move(b[0], b[1], { steps: 5 }); await page.mouse.up(); if (key) await page.keyboard.up(key) }
  await page.click('text=Blank sheet'); await page.keyboard.press('r'); await click(page, 20, 20); await page.mouse.move(...(await at(page, 60, 60))); await page.keyboard.type('100x60'); await page.keyboard.press('Enter')
  await page.locator('text=Add 4 walls').waitFor() // the first closed shape is ready for walls
  await page.keyboard.press('Escape'); await drag(await at(page, 60, 20), await at(page, 60, 10)); expect(await side(page)).toContain('Outside 100.0 × 70.0')
  await page.getByLabel('Length', { exact: true }).fill('120'); await page.keyboard.press('Enter'); expect(await side(page)).not.toContain('not joined')
  await menu('undo'); await page.keyboard.press('Escape')
  await page.mouse.dblclick(...(await at(page, 50, 10))); expect(await side(page)).toContain('4 lines selected')
  await drag(await at(page, 60, 10), await at(page, 60, -50), 'Alt'); expect(await count()).toBe(8); await menu('undo'); expect(await count()).toBe(4)
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('lengths in other units, corners in one go, a placed window can be resized, and the cutter is told what to score', opts, async () => {
  const { app, page, errors, menu, answer } = await start(), aside = page.locator('aside'), width = page.locator('dialog.new').getByLabel('Width')
  await width.fill('4 in'); await page.keyboard.press('Enter'); expect(await width.inputValue()).toBe('101.6'); await width.fill('10cm'); await page.keyboard.press('Enter'); expect(await width.inputValue()).toBe('100')
  await width.fill('wide'); await page.keyboard.press('Enter'); expect(await width.inputValue()).toBe('100')
  await page.click('text=Create box'); await cutWindow(page); await aside.getByLabel('Width').first().fill('30'); await page.keyboard.press('Enter'); expect(await aside.getByLabel('Width').first().inputValue()).toBe('30')
  await answer(join(dir, 'guide.svg')); await menu('export-svg'); await page.locator('text=Score or crease only').waitFor(); await page.click('text=Done')
  await answer(join(dir, 'box.png')); await menu('export-png'); await toast(page, /Exported box.png/); expect(readFileSync(join(dir, 'box.png')).subarray(1, 4).toString()).toBe('PNG')
  // The zoom button answers the mouse
  const pct = () => page.locator('.corner span').first().innerText(), was = await pct(); await menu('zoom-in'); await page.waitForTimeout(150); expect(await pct()).not.toBe(was); await page.locator('.corner button').click(); await page.waitForTimeout(100); expect(await pct()).toBe(was)
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('a drawing without units asks for them, and an all-black one says which lines should fold', opts, async () => {
  const file = join(dir, 'black.svg'); writeFileSync(file, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 140"><g fill="none" stroke="#000"><path d="M30 0H130V30H160V110H130V140H30V110H0V30H30Z"/><path d="M30 30H130"/><path d="M30 110H130"/><path d="M30 30V110"/><path d="M130 30V110"/></g></svg>')
  const { app, page, errors } = await start([file]), aside = page.locator('aside')
  await page.locator('text=does not state its size').waitFor(); await aside.locator('button', { hasText: /^mm$/ }).click(); expect(await side(page)).toContain('160 × 140 mm flat')
  expect(await side(page)).toContain('Every line is a cut, so the box is in 5 loose pieces'); await page.click('text=Select the inside lines'); expect(await side(page)).toContain('4 lines selected'); await page.keyboard.press('2')
  expect(await side(page)).toContain('Folds without colliding. Fit not checked'); await page.keyboard.press('Escape'); await aside.getByLabel('Width').first().fill('140'); await page.keyboard.press('Enter'); expect(await side(page)).toContain('The product runs into')
  expect(errors).toEqual([]); await app.close()
})

test.concurrent('a tray from four full-length folds can be saved by cutting its corners', opts, async () => {
  const { app, page, errors } = await start(), line = async (a: [number, number], b: [number, number]) => { await click(page, ...a); await click(page, ...b); await page.keyboard.press('Escape') }
  await page.click('text=Blank sheet'); await page.keyboard.press('r'); await click(page, 0, 0); await page.mouse.move(...(await at(page, 60, 60))); await page.keyboard.type('160x140'); await page.keyboard.press('Enter'); await page.keyboard.press('Escape')
  await page.keyboard.press('l'); await page.keyboard.press('2'); await line([30, 0], [30, 140]); await line([130, 0], [130, 140]); await line([0, 30], [160, 30]); await line([0, 110], [160, 110])
  expect(await side(page)).toContain('the corner needs a cut'); await page.keyboard.press('1'); for (const x of [30, 130]) for (const [a, b] of [[0, 30], [110, 140]]) { await page.keyboard.press('l'); await line([x, a], [x, b]) }
  await page.keyboard.press('v'); await page.click('text=Cut here instead'); expect(await side(page)).not.toContain('Panels miss each other')
  expect(errors).toEqual([]); await app.close()
})
