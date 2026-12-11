const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const { join } = require('node:path')
const { once } = require('node:events')

let server
let database
let origin

async function openWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 760,
    minHeight: 580,
    backgroundColor: '#f8fafc',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: join(__dirname, 'preload.cjs'),
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault()
  })
  await window.loadURL(origin)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows()
    if (window) {
      if (window.isMinimized()) window.restore()
      window.focus()
    }
  })
  app
    .whenReady()
    .then(async () => {
      ipcMain.handle('dialog:selectBackupFolder', async () => {
        const result = await dialog.showOpenDialog({
          title: 'Elegir carpeta para los respaldos',
          properties: ['openDirectory', 'createDirectory'],
        })
        return result.canceled ? null : (result.filePaths[0] ?? null)
      })
      const [{ createApp }, { openDatabase }] = await Promise.all([
        import('../backend/app.js'),
        import('../backend/database/init.js'),
      ])
      database = openDatabase(join(app.getPath('userData'), 'heladeria.db'))
      server = createApp(database).listen(0, '127.0.0.1')
      await once(server, 'listening')
      origin = 'http://127.0.0.1:' + server.address().port
      await openWindow()
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) openWindow()
      })
    })
    .catch((error) => {
      dialog.showErrorBox('Gelato POS', error.message)
      app.quit()
    })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('will-quit', () => {
    server?.close()
    database?.close()
  })
}
