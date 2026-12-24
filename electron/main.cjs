const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron')
const { execFile } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const TYPES = [{ name: 'Dielines', extensions: ['pdf', 'ai', 'svg', 'dxf'] }]
const DEV = process.env.COMPOSER_DEV_URL
let win = null, dirty = false, closing = false, watched = null, pending = null
/** The page may only read or write paths the user picked through a dialog, a drop, or the Finder. */
const granted = new Set()
const grant = p => { granted.add(path.resolve(p)); return p }
const need = p => { if (typeof p !== 'string' || !granted.has(path.resolve(p))) throw new Error('That file was not opened by the user.'); return p }
const send = (channel, ...args) => win?.webContents.send(channel, ...args)

function openPath(file) {
  if (!/\.(pdf|ai|svg|dxf)$/i.test(file)) return
  grant(file)
  if (win && !win.webContents.isLoading()) { send('open', file); win.show() } else { pending = file; if (app.isReady() && !win) createWindow() }
}
app.on('open-file', (e, file) => { e.preventDefault(); openPath(file) })

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 980, minHeight: 620, show: !process.env.COMPOSER_TEST, titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 }, backgroundColor: '#e4e6e5',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: !process.env.COMPOSER_TEST },
  })
  if (DEV) win.loadURL(DEV); else win.loadFile(path.join(__dirname, '../dist/index.html'))
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.on('close', e => {
    if (!dirty || closing || process.env.COMPOSER_TEST) return
    e.preventDefault()
    const pick = dialog.showMessageBoxSync(win, { type: 'warning', message: 'Save changes before closing?', detail: 'Your changes will be lost if you don’t save them.', buttons: ['Save', 'Cancel', 'Don’t Save'], defaultId: 0, cancelId: 1 })
    if (pick === 0) send('menu', 'save-close')
    if (pick === 2) { closing = true; send('menu', 'discard-close') }
  })
  win.on('closed', () => { win = null; dirty = closing = false; unwatch() })
}

const unwatch = () => { if (watched) fs.unwatchFile(watched); watched = null }

const api = {
  ready: () => { const p = pending; pending = null; return p },
  choose: async () => { const r = await dialog.showOpenDialog(win, { filters: TYPES, properties: ['openFile'] }); return r.canceled ? null : grant(r.filePaths[0]) },
  chooseSave: async (name, ext) => {
    if (!/^[a-z]{3}$/.test(ext)) throw new Error('Unknown file type')
    const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] }); return r.canceled ? null : grant(r.filePath)
  },
  read: file => { need(file); app.addRecentDocument(file); return fs.promises.readFile(file) },
  write: async (file, data) => {
    need(file)
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`)
    try { await fs.promises.writeFile(tmp, data); await fs.promises.rename(tmp, file) } // never leaves a half-written file
    catch (e) { await fs.promises.rm(tmp, { force: true }); throw e }
    app.addRecentDocument(file)
  },
  watch: file => {
    unwatch()
    if (!file) return
    watched = need(file)
    // Polling survives editors that replace the file instead of rewriting it
    fs.watchFile(file, { interval: 400 }, (now, was) => { if (now.mtimeMs && now.mtimeMs !== was.mtimeMs) send('changed', file) })
  },
  dirty: v => { dirty = !!v; win?.setDocumentEdited(dirty) },
  title: (name, file) => { win?.setTitle(name); win?.setRepresentedFilename(file ?? '') },
  close: () => { closing = true; win?.close() },
  ask: async (message, detail, buttons) => (await dialog.showMessageBox(win, { type: 'question', message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1 })).response,
  illustrator: file => new Promise((res, rej) => execFile('/usr/bin/open', ['-b', 'com.adobe.illustrator', need(file)], e => (e ? rej(new Error('Adobe Illustrator could not be opened.')) : res()))),
  reveal: file => shell.showItemInFolder(need(file)),
}
for (const [name, fn] of Object.entries(api)) ipcMain.handle(name, (_, ...args) => fn(...args))
// A file dropped on the window: the preload resolves its real path from the drop itself
ipcMain.handle('dropped', (_, file) => openPath(file))

const item = (label, id, accelerator) => ({ label, accelerator, click: () => send('menu', id) })
/** Text fields get the native behaviour; the page ignores the message while one has focus. */
const edit = (label, id, accelerator, native) => ({ label, accelerator, click: () => { win?.webContents[native](); send('menu', id) } })
app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: 'File', submenu: [
      item('New Box…', 'new', 'Cmd+N'), item('Open…', 'open', 'Cmd+O'), { role: 'recentDocuments', label: 'Open Recent', submenu: [{ role: 'clearRecentDocuments' }] }, { type: 'separator' },
      item('Save', 'save', 'Cmd+S'), item('Save As…', 'save-as', 'Shift+Cmd+S'), { type: 'separator' },
      item('Edit in Illustrator', 'illustrator', 'Shift+Cmd+I'), item('Show in Finder', 'reveal'), { type: 'separator' },
      { label: 'Export 3D', submenu: [item('GLB…', 'export-glb', 'Shift+Cmd+E'), item('OBJ…', 'export-obj'), item('STL…', 'export-stl')] }, { label: 'Export for Cutting', submenu: [item('DXF…', 'export-dxf'), item('SVG…', 'export-svg')] }, { label: 'Export Paper Template', submenu: [item('A4…', 'export-a4'), item('US Letter…', 'export-letter')] }, item('Export Picture…', 'export-png'), { type: 'separator' }, { role: 'close' }] },
    { label: 'Edit', submenu: [edit('Undo', 'undo', 'Cmd+Z', 'undo'), edit('Redo', 'redo', 'Shift+Cmd+Z', 'redo'), { type: 'separator' }, edit('Cut', 'cut', 'Cmd+X', 'cut'), edit('Copy', 'copy', 'Cmd+C', 'copy'), edit('Paste', 'paste', 'Cmd+V', 'paste'), item('Duplicate', 'duplicate', 'Cmd+D'), edit('Select All', 'select-all', 'Cmd+A', 'selectAll')] },
    { label: 'Drawing', submenu: [item('Split at Crossings', 'split'), item('Round Corner', 'fillet'), item('Mirror Left to Right', 'mirror-x'), item('Mirror Top to Bottom', 'mirror-y'), item('Rotate 90°', 'rotate'), { type: 'separator' }, item('Swap Mountain and Valley', 'swap'), item('Close Small Gaps', 'close-gaps')] },
    { label: 'View', submenu: [item('Zoom Sheet to Fit', 'fit', 'Cmd+0'), item('Zoom In', 'zoom-in', 'Cmd+Plus'), item('Zoom Out', 'zoom-out', 'Cmd+-'), item('Fold or Unfold', 'play', 'Cmd+Return'), { type: 'separator' }, item('Hold This Version for Comparison', 'compare-now'), item('Compare with File…', 'compare-file'), item('Stop Comparing', 'compare-off'), { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [item('How to Draw a Box in Illustrator', 'help'), item('Keyboard Shortcuts', 'keys')] },
  ]))
  if (process.argv.length > 1) { const f = process.argv.slice(1).find(a => /\.(pdf|ai|svg|dxf)$/i.test(a)); if (f) { grant(path.resolve(f)); pending = path.resolve(f) } }
  createWindow()
  app.on('activate', () => { if (!win) createWindow() })
})
app.on('window-all-closed', () => app.quit())
