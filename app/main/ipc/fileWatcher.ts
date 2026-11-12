import { ipcMain, IpcMainEvent, WebContents } from "electron"
import path from "node:path"
import fs from "fs"

const chokidar = require("chokidar")

let watcher: any = null
let fileWatcher: any = null
let fileWatcherSender: WebContents | null = null
const watchedFiles = new Set<string>()

function stop(): void {
    if (watcher) {
        try {
            watcher.close()
        } catch {
        }
        watcher = null
    }
}

ipcMain.on("watch-folder", (event: IpcMainEvent, rootPath: string) => {
    stop()

    if (!rootPath || typeof rootPath !== "string") return

    watcher = chokidar.watch(rootPath, {
        ignoreInitial: true,
        ignorePermissionErrors: true,
        ignored: /(^|[\\/])(node_modules|\.git|\.hg|\.svn|dist|dist-esm)([\\/]|$)/,
        depth: 24
    })

    const send = (type: string, changedPath: string) => {
        if (!event.sender.isDestroyed()) {
            event.sender.send("explorer-fs-change", { type, path: changedPath })
        }
    }

    watcher
        .on("add", (p: string) => send("add", p))
        .on("unlink", (p: string) => send("unlink", p))
        .on("addDir", (p: string) => send("addDir", p))
        .on("unlinkDir", (p: string) => send("unlinkDir", p))
})

ipcMain.on("unwatch-folder", () => stop())

const selfWrites = new Map<string, string>()

function fileKey(filePath: string): string {
    const resolved = path.resolve(filePath)
    return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

const normalizeEol = (text: string) => text.replace(/\r\n?/g, "\n")

export function rememberWrite(filePath: string, content: string): void {
    if (!filePath || typeof content !== "string") return
    selfWrites.set(fileKey(filePath), normalizeEol(content))
}

async function sendFileChange(type: string, changedPath: string): Promise<void> {
    if (!fileWatcherSender || fileWatcherSender.isDestroyed()) return

    let content: string
    try {
        content = normalizeEol(await fs.promises.readFile(changedPath, "utf8"))
    } catch {
        return
    }

    if (selfWrites.get(fileKey(changedPath)) === content) return
    selfWrites.delete(fileKey(changedPath))

    if (!fileWatcherSender.isDestroyed()) {
        fileWatcherSender.send("open-file-change", { type, path: changedPath, content })
    }
}

function ensureFileWatcher(): any {
    if (fileWatcher) return fileWatcher

    fileWatcher = chokidar.watch([], {
        ignoreInitial: true,
        ignorePermissionErrors: true,
        awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 40 }
    })

    fileWatcher
        .on("change", (p: string) => sendFileChange("change", p))
        .on("add", (p: string) => sendFileChange("change", p))

    return fileWatcher
}

ipcMain.on("watch-file", (event: IpcMainEvent, filePath: string) => {
    if (!filePath || typeof filePath !== "string") return

    fileWatcherSender = event.sender
    if (watchedFiles.has(filePath)) return

    watchedFiles.add(filePath)
    ensureFileWatcher().add(filePath)
})

ipcMain.on("unwatch-file", (_event: IpcMainEvent, filePath: string) => {
    if (!filePath || typeof filePath !== "string" || !watchedFiles.has(filePath)) return

    watchedFiles.delete(filePath)
    selfWrites.delete(fileKey(filePath))
    fileWatcher?.unwatch(filePath)
})
