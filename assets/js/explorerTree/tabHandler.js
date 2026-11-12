import {
    toBase64,
    capitilize,
    escapeHtml,
    runSandbox,
    clearRuntimeErrors,
    isFloat,
    isStringifiedObject,
    createNotify,
    getTheme,
    SideBarIconManager,
    Languages,
    showCodeWindowVisuals,
    Filenames,
    CodeTemplates,
    dedent,
    GLS,
    setAppTitle,
    setTabName,
    EditorAdapter
} from "../lib.js"
import { BottomWindow, closeAllWindows } from "../handlers/BottomWindowHandler.js"
import { bindImageZoomHandlers } from "../handlers/imageZoomHandler.js"
import { Setting } from "../settings.js"
import { getFileIconUrl } from "../iconRegistry.js"
import {
    setCurrentLanguage,
    setColumn,
    setTabSize,
    setSymbols,
    setErrors,
    toggleCodeFooter,
    setLine,
} from "../handlers/bottomTabHandler.js"
import { Console } from "../handlers/terminalHandler.js"
import { initHoverTooltip } from "../handlers/hoverTooltip.js"
import { minifyJS, minifyCSS } from "../handlers/minifyHandlers.js"
import { initCodeContextMenu, destroyCodeContextMenu } from "../codeContextMenu.js"
import { enableSave, disableSave, isAutoSaveEnabled, getAutoSaveValue } from "../../../app/renderer.js"
import { bus, sendEvent } from "../bus.js"
import { stopFsWatch } from "./fsWatch.js"

import { renderPyMsgSuccess, renderPyMsgErr } from "../terminalRenderer/PyRuntimeHandler.js"

import { triggerEditorChanged, triggerEditorClicked } from "./triggers.js"
import { TopWindowList } from "../topWindowHandler/topWindowList.js"
import { setEditorContext } from "./helpers/setEditorContext.js"
import { setFileDiagnostics } from "./explorerDiagnostics.js"
import { Modal } from "../modalsHandler/engine.js"
import { electronAPI } from "../global.js"
import { closeConfirmModal } from "../modals/closeConfirm.js"

export const recentlyClosed = new Map();
export const tabsByPath = new Map();

export let currentContent = ""
export let currentPath = null;
export let previewTabPath = null;

export const tabsBar = document.querySelector(".code-tabs");
export const editorWrapper = document.querySelector(".code-inner__wrapper");
export const startScreen = document.querySelector("#main-code");

const codeToolsWrapper = document.querySelector("#code-tools")
const templateChooseCodeTool = document.querySelector("#code-tools_template-choose")

async function bindCodeTools({ editor, extension }) {
    const gls = GLS.initLocal()
    const placeholderRegex = /%\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/gm;
    const oldInstance = TopWindowList.get("chooseTemplate")

    function extractPlaceholders(str) {
        return [...str.matchAll(placeholderRegex)].map(match => match[1].trim());
    }
    function clearPlaceholders(str) {
        return str.replaceAll(placeholderRegex, "")
    }
    function lgls(key, props = {}) {
        return gls.get(`modals.templates.${key}`, props)
    }

    if (oldInstance != undefined) {
        oldInstance.destroy()
    }

    Modal.destroy("templatePlaceholders")

    const list = CodeTemplates.list()

    if (extension in list) {
        templateChooseCodeTool.classList.remove("disabled")

        const item = list[extension]
        const currentTemplates = Object.keys(item).map(id => ({
            name: item[id].name,
            id: id
        }))

        const chooseTemplateList = new TopWindowList("chooseTemplate", currentTemplates)
        chooseTemplateList.bind(templateChooseCodeTool)

        chooseTemplateList.on("click", (data) => {
            const id = parseInt(data.id)
            let templateContent = dedent(item[id].content)
            const placeholders = extractPlaceholders(templateContent)

            if (placeholders.length > 0) {
                const modalInputs = []

                placeholders.forEach(p => {
                    modalInputs.push(
                        {
                            type: "input",
                            placeholder: capitilize(p).replaceAll(/[-_]/g, " "),
                            id: p
                        }
                    )
                })

                const modal = Modal.create(
                    {
                        id: "templatePlaceholders",
                        name: "templatePlaceholders",
                        modalClassList: ["window"],
                        size: "mini",
                        title: lgls("placeholders.title"),

                        content: [
                            {
                                type: "row",
                                gap: 15,
                                classList: ['background'],
                                items: [
                                    {
                                        type: "placeholder",
                                        title: lgls("placeholders.inner.title"),
                                        description: lgls("placeholders.inner.description")
                                    },
                                    ...modalInputs,
                                    {
                                        type: "container",
                                        id: "buttonsContainer"
                                    },
                                    {
                                        type: "button",
                                        id: "templateOk",
                                        title: lgls("placeholders.inner.confirmBtn"),
                                        container: "#buttonsContainer"
                                    },
                                    {
                                        type: "button",
                                        id: "templateSkip",
                                        title: lgls("placeholders.inner.skipBtn"),
                                        container: "#buttonsContainer",
                                        class: "secondary"
                                    }
                                ]
                            }
                        ]
                    }
                )

                modal.open()

                const modalEl = modal.el
                const skipBtn = modalEl.querySelector("#templateSkip")
                const okBtn = modalEl.querySelector("#templateOk")

                skipBtn.onclick = () => {
                    editor.setValue(clearPlaceholders(templateContent))
                    modal.close()
                }

                okBtn.onclick = () => {
                    templateContent = templateContent.replace(
                        placeholderRegex,
                        (_, key) => {
                            const input = modalEl.querySelector(`#${key.trim()}`);
                            return input ? input.value : "";
                        }
                    );

                    editor.setValue(templateContent)
                    modal.close()
                }
            }
            else {
                editor.setValue(clearPlaceholders(templateContent))
            }
        })
    }
    else {
        templateChooseCodeTool.classList.add("disabled")
    }
}

const globalButtonsInitialized = new Map();
let isLiveServerActive = false;
const codeContextMenuPerTab = new Map();

const MAX_LIVE_EDITORS = 5;
const liveOrder = [];

export function getRecContent(rec) {
    if (!rec) return "";
    if (rec.hibernated) return rec.hibernated.content;
    return rec.editor ? rec.editor.getValue() : "";
}

function hibernateRec(rec) {
    if (!rec || rec.hibernated || isNonText(rec) || !rec.editor) return;
    if (rec.tabEl.classList.contains("not-saved")) return;

    rec.hibernated = {
        content: rec.editor.getValue(),
        cursor: rec.editor.getCursorPosition(),
        scrollTop: rec.editor.getScrollTop()
    };

    rec._suspend = true;
    rec.editor.setValueNoHistory("");
    rec._suspend = false;
}

function restoreRec(rec) {
    if (!rec || !rec.hibernated) return;

    const { content, cursor, scrollTop } = rec.hibernated;
    rec.hibernated = null;

    rec._suspend = true;
    rec.editor.setValueNoHistory(content);
    rec._suspend = false;

    if (cursor) rec.editor.moveCursorTo(cursor.row, cursor.column);
    if (typeof scrollTop === "number") rec.editor.setScrollTop(scrollTop);

    if (typeof rec.recomputeContext === "function") rec.recomputeContext();
}

function touchLive(path) {
    const existing = liveOrder.indexOf(path);
    if (existing !== -1) liveOrder.splice(existing, 1);
    liveOrder.push(path);

    let idx = 0;
    while (liveOrder.length > MAX_LIVE_EDITORS && idx < liveOrder.length) {
        const p = liveOrder[idx];
        if (p === path) { idx++; continue; }

        const rec = tabsByPath.get(p);
        if (!rec || isNonText(rec) || rec.tabEl.classList.contains("not-saved")) { idx++; continue; }

        hibernateRec(rec);
        liveOrder.splice(idx, 1);
    }
}

export const autosaveTimers = new Map();
export const AUTOSAVE_DELAY = 800;

function scheduleAutosave(tabEl) {
    if (!isAutoSaveEnabled()) return;

    const autoSaveValue = getAutoSaveValue();

    const path = tabEl.getAttribute("data-path");
    const rec = tabsByPath.get(path);

    if (!rec || isNonText(rec) || rec.new || rec._suspend || rec.hibernated) return;

    console.log(autoSaveValue)

    if (autoSaveValue == "timer") {
        tabEl.classList.remove("autosave-fix")

        const previous = autosaveTimers.get(path);
        if (previous) clearTimeout(previous);

        autosaveTimers.set(path, setTimeout(() => {
            autosaveTimers.delete(path);
            runAutosave(path)
        }, AUTOSAVE_DELAY));
    }
    else if (autoSaveValue == "change") {
        tabEl.classList.add("autosave-fix")
        runAutosave(path)
    }
    else if (autoSaveValue == "off") {
        tabEl.classList.remove("autosave-fix")
    }
}

function cancelAutosave(path) {
    const t = autosaveTimers.get(path);
    if (t) { clearTimeout(t); autosaveTimers.delete(path) }
}

async function runAutosave(path) {
    const rec = tabsByPath.get(path);
    if (!rec || rec.hibernated || isNonText(rec) || rec.new) return;

    if (rec._saving) { scheduleAutosave(rec.tabEl); return; }

    const content = rec.editor.getValue();
    rec._saving = true;

    let saveStatus;
    try {
        saveStatus = await window.electron.saveFile(path, content);
    } finally {
        rec._saving = false;
    }

    if (saveStatus.success && tabsByPath.get(path) === rec && rec.editor.getValue() === content) {
        rec.tabEl.classList.remove('not-saved');
    }
}

const UNREADABLE_EXTENSIONS = new Set([
    "exe", "dll", "msi", "sys", "scr", "so", "dylib", "o", "obj", "a", "lib", "bin", "dat",
    "class", "jar", "pyc", "pyd", "wasm", "node", "pdb", "apk", "ipa", "deb", "rpm", "dmg", "iso", "img",
    "zip", "7z", "rar", "gz", "tgz", "tar", "xz", "bz2", "zst",
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods",
    "mp3", "wav", "ogg", "flac", "aac", "m4a", "mp4", "mkv", "avi", "mov", "webm", "wmv",
    "ttf", "otf", "woff", "woff2", "eot", "psd", "tif", "tiff", "heic",
    "db", "sqlite", "sqlite3"
]);

export function isUnreadableFile(extension, content) {
    if (UNREADABLE_EXTENSIONS.has((extension || "").toLowerCase())) return true;
    return typeof content === "string" && content.slice(0, 8192).includes("\u0000");
}

const isNonText = (rec) => !!rec && (rec.isImage || rec.isUnreadable);

function renderUnreadable(pane) {
    const gls = GLS.initLocal();
    const el = document.createElement("div");
    el.className = "code-unreadable";
    el.innerHTML = `
        <span class="material-symbols-rounded">data_object</span>
        <h2 gls="editor.unreadable.title">${escapeHtml(gls.get("editor.unreadable.title"))}</h2>
        <p gls="editor.unreadable.description">${escapeHtml(gls.get("editor.unreadable.description"))}</p>
    `;
    pane.appendChild(el);
}

const normalizeEol = (text) => text.replace(/\r\n?/g, "\n");
const pathKey = (p) => (p || "").replace(/\\/g, "/").toLowerCase();

function findRecByPath(changedPath) {
    if (tabsByPath.has(changedPath)) return [changedPath, tabsByPath.get(changedPath)];
    const key = pathKey(changedPath);
    for (const [p, rec] of tabsByPath) {
        if (pathKey(p) === key) return [p, rec];
    }
    return [null, null];
}

function applyDiskContent(path, rec, diskContent) {
    if (!rec || isNonText(rec) || rec.new || typeof diskContent !== "string") return;

    const disk = normalizeEol(diskContent);
    if (normalizeEol(getRecContent(rec)) === disk) {
        rec._externalNotified = null;
        return;
    }

    if (rec.tabEl.classList.contains("not-saved")) {
        if (rec._externalNotified === disk) return;
        rec._externalNotified = disk;
        createNotify({
            icon: "sync_problem",
            title: "File changed on disk",
            content: `${rec.fileName} was modified outside the editor. Your unsaved changes were kept.`
        });
        return;
    }

    rec._externalNotified = null;

    if (rec.hibernated) {
        rec.hibernated.content = disk;
        return;
    }

    rec._suspend = true;
    try {
        rec.editor.applyExternalValue(disk);
    } finally {
        rec._suspend = false;
    }

    if (typeof rec.recomputeContext === "function") rec.recomputeContext();
}

window.electron?.onOpenFileChange?.(({ path: changedPath, content }) => {
    const [path, rec] = findRecByPath(changedPath);
    if (rec) applyDiskContent(path, rec, content);
});

function dropLive(path) {
    const i = liveOrder.indexOf(path);
    if (i !== -1) liveOrder.splice(i, 1);
}

function setTabColor(tab, color) {
    if (color == undefined) {
        tab.style.cssText += `--tab-color: var(--text-color)`
    }
    else {
        tab.style.cssText += `--tab-color: ${color}`
    }
}

function updateTabDiagnostics(tab, state) {
    if (!tab) return;

    const errorCount = state?.errorCount || 0;
    const warnCount = state?.warnCount || 0;

    tab.classList.toggle("error", errorCount > 0);
    tab.classList.toggle("warn", errorCount === 0 && warnCount > 0);

    const errEl = tab.querySelector(".tab-info__error");
    const warnEl = tab.querySelector(".tab-info__warn");

    if (errEl) errEl.textContent = errorCount > 0 ? String(errorCount) : "";
    if (warnEl) warnEl.textContent = warnCount > 0 ? String(warnCount) : "";
}

let settingsObject = {}

export function updateTabPath(oldPath, newPath, newName) {
    const rec = tabsByPath.get(oldPath);
    if (!rec) return;

    tabsByPath.delete(oldPath);
    tabsByPath.set(newPath, rec);
    rec.tabEl.setAttribute("data-path", newPath);

    window.electron.unwatchFile?.(oldPath);
    if (!isNonText(rec)) window.electron.watchFile?.(newPath);

    const nameEl = rec.tabEl.querySelector(".file-name");
    if (nameEl && newName) {
        nameEl.textContent = newName;
    }

    if (currentPath === oldPath) {
        currentPath = newPath;
    }
}

export class themeEditors {
    static current = {}
    static themes = window.CodeMirror.ThemeParents

    constructor(editor) {
        this.editor = editor
    }

    static add(id, value) {
        this.themes[id] = value
    }
    static getThemes() {
        return this.themes
    }
    static has(id) {
        return id in this.themes;
    }

    apply(id) {
        this.current = id
        this.editor.setTheme(themeEditors.themes[id])
    }
}

function addThemeModificator(editor) {
    function proccess(theme) {
        if (themeEditors.has(theme)) {
            editor.setTheme(themeEditors.themes[theme])

            themeEditors.current = {
                name: theme,
                codemirror: themeEditors.themes[theme]
            }
        }
    }
    proccess(getTheme())

    const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            if (mutation.type === "attributes" && mutation.attributeName === "theme") {
                const theme = document.body.getAttribute("theme")
                proccess(theme)
            }
        }
    })

    observer.observe(document.body, {
        attributes: true,
        attributeFilter: ["theme"]
    })

    editor.onDestroy(() => observer.disconnect())
}

function initializeGlobalButtons(settings = {}) {
    if (globalButtonsInitialized.get("initialized")) return;

    const SideBarLiveServerIcon = new SideBarIconManager("startLiveServer");

    const handleRuntimeErrorsClick = (e) => {
        e.preventDefault()
        if (!currentPath) return;
        const rec = tabsByPath.get(currentPath);
        if (rec && rec.ErrorsHistoryWindow) {
            rec.ErrorsHistoryWindow.toggle()
        }
    }
    const runtimeErrorsBtn = document.querySelector("#runtimeErrors");
    if (runtimeErrorsBtn) {
        runtimeErrorsBtn.addEventListener("click", handleRuntimeErrorsClick);
    }

    const handleMDPreviewClick = (e) => {
        e.preventDefault()
        if (!currentPath) return;
        const rec = tabsByPath.get(currentPath);
        if (!rec) return;

        const MDPreviewWindow = new BottomWindow("MDPreview", { title: `Preview · ${rec.tabEl.querySelector(".file-name").textContent}` })
        MDPreviewWindow.fullscreen()
        MDPreviewWindow.show()
        MDPreviewWindow.clear()

        const editor = rec.editor;
        MDPreviewWindow.set(marked.parse(editor.getValue()))
    }
    const mdPreviewBtn = document.querySelector("#MDPreview");
    if (mdPreviewBtn) {
        mdPreviewBtn.addEventListener("click", handleMDPreviewClick);
    }

    const handleJSMinifyClick = (e) => {
        e.preventDefault()
        if (!currentPath) return;
        const rec = tabsByPath.get(currentPath);
        if (!rec) return;

        let value = rec.editor.getValue()
        rec.editor.setValue(minifyJS(value))
    }
    const jsMinifyBtn = document.querySelector("#js-minify");
    if (jsMinifyBtn) {
        jsMinifyBtn.addEventListener("click", handleJSMinifyClick);
    }

    const handleCSSMinifyClick = (e) => {
        e.preventDefault()
        if (!currentPath) return;
        const rec = tabsByPath.get(currentPath);
        if (!rec) return;

        let value = rec.editor.getValue()
        rec.editor.setValue(minifyCSS(value))
    }
    const cssMinifyBtn = document.querySelector("#css-minify");
    if (cssMinifyBtn) {
        cssMinifyBtn.addEventListener("click", handleCSSMinifyClick);
    }

    const handleCodeConsoleClick = async (e) => {
        e.preventDefault()

        const globalTerminalWindow = new BottomWindow("globalTerminal", { title: "Terminal" })
        globalTerminalWindow.show()
        globalTerminalWindow.autoScrollBottom()
        globalTerminalWindow.win.classList.add("console")

        const rootPath = window.__pathContext?.rootPath
        if (rootPath) {
            new Console(globalTerminalWindow, rootPath)
        } else if (currentPath) {
            new Console(globalTerminalWindow, currentPath)
        } else {
            const pcInfo = await window.electron.getUserPcInfo()
            new Console(globalTerminalWindow, pcInfo.homedir)
        }
    }
    const codeConsoleBtn = document.querySelector("#code-console");
    if (codeConsoleBtn) {
        codeConsoleBtn.addEventListener("click", handleCodeConsoleClick);
    }

    const handleStartLiveServerClick = async (e) => {
        e.preventDefault()
        if (!currentPath) return;

        if (isLiveServerActive == false) {
            let server = await window.electron.startLiveServer(currentPath)

            if (server.success) {
                isLiveServerActive = true
                SideBarLiveServerIcon.set("active")
                SideBarLiveServerIcon.blink()

                createNotify(
                    {
                        type: "success",
                        icon: "sensors",
                        title: "Live server enabled",
                        content: server.url
                    }
                )
            }
            else {
                createNotify(
                    {
                        type: "danger",
                        icon: "sensors",
                        title: "Live server error",
                        content: server.error
                    }
                )
            }
        }
        else {
            let server = await window.electron.stopLiveServer()

            if (server.success) {
                isLiveServerActive = false
                SideBarLiveServerIcon.set("unactive")
                SideBarLiveServerIcon.blink(false)

                createNotify(
                    {
                        type: "warn",
                        icon: "sensors",
                        title: "Live server disabled",
                        content: "Live server is not working now"
                    }
                )
            }
            else {
                isLiveServerActive = false

                createNotify(
                    {
                        type: "danger",
                        icon: "sensors",
                        title: "Live server error",
                        content: server.error
                    }
                )
            }
        }
    }
    const startLiveServerBtn = document.querySelector("#startLiveServer");
    if (startLiveServerBtn) {
        startLiveServerBtn.addEventListener("click", handleStartLiveServerClick);
    }

    const handleRuntimeOutputPythonClick = async (e) => {
        const pyInfo = await window.electron.getPython()

        e.preventDefault()
        if (!currentPath) return;
        const rec = tabsByPath.get(currentPath);
        if (!rec) return;

        const RuntimeHistoryWindow = new BottomWindow("runtimeHistoryPython", { title: "Python" })
        RuntimeHistoryWindow.show()
        RuntimeHistoryWindow.clear()

        let pythonRunMethod = "installed"

        if ("editor" in settings && "pythonRunnerMethod" in settings.editor) {
            pythonRunMethod = settings.editor.pythonRunnerMethod
        }

        const pythonResult = await window.electron.runPython({ filePath: currentPath, useEmbed: pythonRunMethod == "builtin" })

        if (pythonResult.type == "success") {
            renderPyMsgSuccess({ RuntimeHistoryWindow: RuntimeHistoryWindow, pythonResult: pythonResult, method: pythonRunMethod })
        }
        if (pythonResult.type == "error") {
            renderPyMsgErr({ RuntimeHistoryWindow: RuntimeHistoryWindow, pythonResult: pythonResult, method: pythonRunMethod })
        }
    }
    const runtimeOutputPythonBtn = document.querySelector("#runtimeOutputPython");
    if (runtimeOutputPythonBtn) {
        runtimeOutputPythonBtn.addEventListener("click", handleRuntimeOutputPythonClick);
    }

    const handleRuntimeOutputClick = async (e) => {
        e.preventDefault()
        if (!currentPath) return;
        const rec = tabsByPath.get(currentPath);
        if (!rec) return;

        const RuntimeHistoryWindow = new BottomWindow("runtimeHistory", { title: "Runtime" })
        RuntimeHistoryWindow.show()
        RuntimeHistoryWindow.clear()

        const evaluatedCode = runSandbox(rec.editor.getValue())

        if (typeof evaluatedCode == "object") {
            evaluatedCode.forEach(e => {
                const type = e.type
                let args = e.args
                const line = e.line - 2 > 0 ? e.line - 2 : 0
                const col = e.col

                const icons = {
                    log: "subdirectory_arrow_right",
                    error: "error",
                    warn: "warning"
                }
                const types = {
                    log: "default",
                    error: "error",
                    warn: "warning"
                }

                let argType = null
                if (args.length == 1) {
                    argType = typeof args[0]

                    if (isStringifiedObject(args[0]) == "object") {
                        argType = "object:dict"
                    }
                    if (isStringifiedObject(args[0]) == "array") {
                        argType = "object:array"
                    }

                    if (argType == "number") {
                        argType = isFloat(args[0]) ? argType += ":float" : argType += ":int"
                    }
                }

                const runtimeOutputEl = document.createElement("div")
                runtimeOutputEl.classList.add(`log-${types[type]} bottom-window__item`)

                const transluentSpan = document.createElement("span")
                transluentSpan.className = "translucent bottom-window__item"
                transluentSpan.textContent = `${line}:${col}`
                runtimeOutputEl.appendChild(transluentSpan)

                if (argType != null) {
                    const typeSpan = document.createElement("span")
                    typeSpan.className = `runtime-typeof ${argType.split(":")[0]}`
                    typeSpan.textContent = argType.toUpperCase()
                    runtimeOutputEl.appendChild(typeSpan)
                }

                const iconSpan = document.createElement("span")
                iconSpan.className = "material-symbols-rounded"
                iconSpan.textContent = icons[type]
                runtimeOutputEl.appendChild(iconSpan)

                if (args.join(", ").length == 0) {
                    const emptySpan = document.createElement("span")
                    emptySpan.className = "translucent"
                    emptySpan.textContent = "Empty"
                    runtimeOutputEl.appendChild(emptySpan)
                } else {
                    const argsSpan = document.createElement("span")
                    argsSpan.textContent = args.join(", ")
                    runtimeOutputEl.appendChild(argsSpan)
                }

                RuntimeHistoryWindow.add(runtimeOutputEl)
            })
        }
    }
    const runtimeOutputBtn = document.querySelector("#runtimeOutput");
    if (runtimeOutputBtn) {
        runtimeOutputBtn.addEventListener("click", handleRuntimeOutputClick);
    }

    globalButtonsInitialized.set("initialized", true);
}

function initializeChangeTabSizeButton(settings) {
    let currentTabSize = 2;

    if ("editor" in settings && "tabSize" in settings.editor) {
        if (settings.editor.tabSize != undefined && settings.editor.tabSize.length != 0) {
            currentTabSize = settings.editor.tabSize
        }
    }

    const el = document.querySelector("#changeTabSize")

    function set(size) {
        if (!currentPath) return;
        const rec = tabsByPath.get(currentPath);
        if (!rec) return;

        rec.editor.setTabSize(size)
        setTabSize(size)
    }

    setTimeout(() => {
        set(currentTabSize)
    }, 100)

    const changeTabSizeList = new TopWindowList("changeTabSizeWindow",
        [
            {
                name: "2 Tabs",
                id: 2
            },
            {
                name: "4 Tabs",
                id: 4
            },
            {
                name: "8 Tabs",
                id: 8
            }
        ]
    )

    changeTabSizeList.on("click", (d) => {
        set(d.id)
    })

    changeTabSizeList.bind(el)
}

function updateVisibleOnElements(extension, language) {
    document.querySelectorAll("[visibleOn]").forEach(element => {
        let val = element.getAttribute("visibleOn")

        if (val.includes("language:")) {
            let lang = val.split("language:")[1].trim()

            if (extension == lang) {
                element.classList.remove("hidden")
            }
            else {
                element.classList.add("hidden")
            }
        }
        if (val.includes("mode:")) {
            let mode = val.split("mode:")[1].trim()

            if (language.mode == mode) {
                element.classList.remove("hidden")
            }
            else {
                element.classList.add("hidden")
            }
        }
    })
}

function initExtensionEditorAPIEvents({ editor }) {
    window.electron.ext.editor.api.onReplace((data) => {
        const findString = data.findString
        const replaceString = data.replaceString

        editor.find(findString, {
            caseSensitive: true,
            wholeWord: false,
            regExp: false
        });

        editor.replace(replaceString);
    })
}

export async function openTab(path, content, extension, name, pathContext, isNew = false, settings = {}, isPreview = false) {
    let language = Languages.get(extension)
    const isImage = language.name == "Image" || extension == "svg"
    const isUnreadable = !isImage && !isNew && isUnreadableFile(extension, content)
    const isText = !isImage && !isUnreadable

    closeAllWindows()
    setAppTitle(name)

    currentContent = content
    settingsObject = settings

    const cached = recentlyClosed.get(path) || null;
    const id = toBase64(path);

    const pane = document.createElement("div");
    pane.className = "code";
    pane.id = id;
    editorWrapper.appendChild(pane);

    let fileNameInfo = Filenames.get(name)

    const codeMirrorView = window.CodeMirror.create(
        document.getElementById(id),
        {
            value: isText ? content : ""
        }
    )

    const editor = new EditorAdapter(codeMirrorView);

    if (isUnreadable) {
        editor.readOnly(true)
        renderUnreadable(pane)
    }
    else if (isImage) {
        editor.readOnly(true)
        renderImageView(pane, path)
    }

    const scrollDOM = editor.instance.scrollDOM
    scrollDOM.addEventListener("scroll", () => {
        pane.classList.toggle("scrolled", scrollDOM.scrollTop > 0)
    }, { passive: true })

    const ErrorsHistoryWindow = new BottomWindow("errorsHistory", { title: "Errors history" })
    clearRuntimeErrors()

    if (isText) enableSave()
    else disableSave()

    initCodeContextMenu(path, pathContext, editor)
    codeContextMenuPerTab.set(path, true)

    if (isText) initHoverTooltip({ editor, path })

    initializeGlobalButtons(settings)
    initializeChangeTabSizeButton(settings)
    updateVisibleOnElements(extension, language)

    if (isText) editor.setValue(content ?? "", -1);
    editor.resetUndoManager();
    setErrors(editor.getAnnotations())

    if (cached && isText && normalizeEol(cached.content ?? "") === normalizeEol(content ?? "")) {
        if (cached.cursor) {
            try { editor.moveCursorTo(cached.cursor.row, cached.cursor.column); } catch (_) { }
        }
        if (typeof cached.scrollTop === "number") editor.setScrollTop(cached.scrollTop);
    }

    editor.setLanguage(fileNameInfo == false ? extension : fileNameInfo.mode);
    editor.setOptions({
        enableBasicAutocompletion: false,
        enableSnippets: true,
        enableLiveAutocompletion: true,
        animatedScroll: true,
        cursorStyle: "smooth",
        fixedWidthGutter: true
    });

    editor.setColorComments(!("editor" in settings && settings.editor.coloredComments === false));

    window.electron.triggers.sendFileOpened(
        {
            path: path,
            extension: extension,
            name: name,
            context: pathContext ?? undefined
        }
    )
    sendEvent("file-opened-event",
        {
            editor: editor,
            path: path,
            extension: extension,
            name: name,
            context: pathContext ?? undefined
        }
    )

    await setEditorContext({}, {
        editor: editor,
        language: language,
        updateEditorData: updateEditorData,
        path: path,
        settings: settings
    })

    addThemeModificator(editor)

    // trigger first ace mode changed

    triggerEditorChanged({ editor: editor, extension: extension, language: language })
    initExtensionEditorAPIEvents({ editor: editor })

    let cursorChangeTimer = null

    function triggerCursorChanged() {
        updateEditorData()

        clearTimeout(cursorChangeTimer)
        cursorChangeTimer = setTimeout(() => {
            triggerEditorClicked({ editor: editor, extension: extension, language: language })
        }, 100)
    }

    //

    editor.onWheel((e) => {
        if (!e.ctrlKey && !e.metaKey) return
        e.preventDefault()
        e.stopPropagation()
        const px = parseFloat(getComputedStyle(document.body).getPropertyValue('--editor-font-size'))
        const next = Math.min(200, Math.max(50, Math.round(px / 15 * 100) + (e.deltaY < 0 ? 5 : -5)))
        Setting.editorTextSize(next)
    }, { passive: false, capture: true })

    const languageContextName = fileNameInfo != false ? `${fileNameInfo.name} (${fileNameInfo.mode.toUpperCase()})` : language.name
    setCurrentLanguage(languageContextName, { editor: editor })

    if (tabsByPath.has(path)) {
        activateTab(tabsByPath.get(path).tabEl);
        return;
    }

    function updateEditorData() {
        const cursor = editor.getCursorPosition();
        const editorValue = editor.getValue();

        setColumn(cursor.column + 1);
        setLine(cursor.row + 1);

        setSymbols(editorValue.length);
        setErrors(editor.getAnnotations());

        codeToolsWrapper.classList.toggle(
            "hidden",
            editorValue.trim().length > 0
        );
    }

    editor.onAfterRender(() => {
        bindCodeTools({ editor: editor, extension: extension })
    })

    editor.onChangeCursor(triggerCursorChanged)

    editor.onMouseDown(function () {
        updateEditorData()
    });

    editor.onFocus(function () {
        updateEditorData()
    });

    editor.onClick(async () => {
        await setEditorContext({ errorsUpdate: false }, {
            editor: editor,
            language: language,
            updateEditorData: updateEditorData,
            path: path,
            settings: settings
        })
        triggerCursorChanged()
    });

    const tab = document.createElement("div");

    tab.className = "code-tab" + (isPreview ? " preview" : "");
    tab.setAttribute("data-id", id);
    tab.setAttribute("data-path", path);

    // colored tabs
    if ("editor" in settings && "coloredTabs" in settings.editor && settings.editor.coloredTabs) {
        setTabColor(tab, language.color)
    }

    const iconPath = getFileIconUrl(name);
    let tabIcon = `<img class="file-icon" src="${iconPath}" alt="icon">`;
    tab.innerHTML = `
            <span class="tab-glow"></span>
            ${tabIcon}
            <span class="file-name">${escapeHtml(name)}</span>
            <span class="tab-info tab-info__error"></span>
            <span class="tab-info tab-info__warn"></span>
            <span class="material-symbols-rounded" id="tab-close">close</span>
        `;
    tabsBar.appendChild(tab);

    if (typeof editor.onDiagnosticsChange === "function") {
        editor.onDiagnosticsChange((state) => {
            updateTabDiagnostics(tab, state);
            setFileDiagnostics(tab.getAttribute("data-path"), state);
        });
    }

    tab.draggable = true

    tab.addEventListener('dragstart', () => {
        tab.classList.add('dragging')
        console.log('dragstart')
    })

    tab.addEventListener('dragend', () => {
        tab.classList.remove('dragging')
        tabsBar.querySelectorAll('.drag-over-left, .drag-over-right')
            .forEach(t => t.classList.remove('drag-over-left', 'drag-over-right'))

        console.log('dragend')
    })

    tab.addEventListener('dragover', (e) => {
        e.preventDefault()
        const dragging = tabsBar.querySelector('.dragging')
        if (!dragging || dragging === tab) return
        tabsBar.querySelectorAll('.drag-over-left, .drag-over-right')
            .forEach(t => t.classList.remove('drag-over-left', 'drag-over-right'))
        const { left, width } = tab.getBoundingClientRect()
        tab.classList.add(e.clientX < left + width / 2 ? 'drag-over-left' : 'drag-over-right')

        console.log('dragover')
    })

    tab.addEventListener('dragleave', () => {
        tab.classList.remove('drag-over-left', 'drag-over-right')

        console.log('dragleave')
    })

    tab.addEventListener('drop', (e) => {
        e.preventDefault()
        const dragging = tabsBar.querySelector('.dragging')
        if (!dragging || dragging === tab) return
        const { left, width } = tab.getBoundingClientRect()
        tabsBar.insertBefore(dragging, e.clientX < left + width / 2 ? tab : tab.nextSibling)
        tab.classList.remove('drag-over-left', 'drag-over-right')

        console.log('drop')
    })

    // if tab is a new file (from dragNdrop or smth)

    if (isNew) {
        showCodeWindowVisuals()
        tab.classList.add("not-saved")
    }

    if (isPreview) {
        previewTabPath = path;
    }

    tabsByPath.set(path, {
        id: id,
        tabEl: tab,
        editor: editor,
        paneEl: pane,
        ErrorsHistoryWindow: ErrorsHistoryWindow,
        language: language,
        isImage: isImage,
        isUnreadable: isUnreadable,
        new: isNew,
        isPreview: isPreview,
        fileName: name,
        color: language.color,
        extension: extension,
        hibernated: null,
        recomputeContext: () => setEditorContext({}, {
            editor: editor,
            language: language,
            updateEditorData: updateEditorData,
            path: path,
            settings: settings
        })
    });

    recentlyClosed.delete(path);

    if (!isNew && isText) window.electron.watchFile?.(path);

    addToHistory(
        {
            actionType: "file-open",
            value: `${name} opened`,
            desc: path
        }
    )

    tab.addEventListener("click", (ev) => {
        ev.preventDefault();
        activateTab(tab);
    });
    tab.addEventListener("auxclick", async (ev) => {
        if (ev.button === 1) {
            ev.preventDefault();
            ev.stopPropagation();
            const isModified = tab.classList.contains("not-saved");
            const settings = await window.electron.readSettings();
            if (isModified && settings?.editor?.confirmCloseTab !== false) {
                showCloseConfirmModal(path, editor);
            } else {
                closeTab(path);
            }
        }
    });
    tab.querySelector("#tab-close").addEventListener("click", async (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        const isModified = tab.classList.contains("not-saved");
        const settings = await window.electron.readSettings();
        if (isModified && settings?.editor?.confirmCloseTab !== false) {
            showCloseConfirmModal(path, editor);
        } else {
            closeTab(path);
        }
    });

    editor.onChange(async () => {
        const livePath = tab.getAttribute("data-path");
        const currentRec = tabsByPath.get(livePath);
        if (currentRec && currentRec._suspend) return;

        tab.classList.add("not-saved");
        scheduleAutosave(tab)

        await setEditorContext({}, {
            editor: editor,
            language: language,
            updateEditorData: updateEditorData,
            path: path,
            settings: settings
        })

        triggerEditorChanged({ editor: editor, extension: extension, language: language })
    });

    activateTab(tab);
}

bus.addEventListener("on-setting-colored-tabs", (data) => {
    const value = data.detail

    // update settings editor.coloredTabs
    if ("editor" in settingsObject && "coloredTabs" in settingsObject.editor) {
        settingsObject.editor.coloredTabs = value
    }

    tabsByPath.forEach(item => {
        const tabEl = item.tabEl

        if (value) {
            tabEl.classList.remove("no-color")
            setTabColor(tabEl, item.color)
        }
        else {
            tabEl.classList.add("no-color")
        }
    })
})

bus.addEventListener("on-setting-colored-comments", (data) => {
    const value = data.detail

    if ("editor" in settingsObject) {
        settingsObject.editor.coloredComments = value
    }

    tabsByPath.forEach(item => {
        if (item.editor) item.editor.setColorComments(value)
    })
})

async function showCloseConfirmModal(path, editor) {
    const fileName = path.split(/[\\/]/).pop();

    const modal = await closeConfirmModal(
        {
            fileName: fileName
        }
    )

    const modalEl = modal.el;
    const saveBtn = modalEl.querySelector("#closeConfirmSave");
    const yesBtn = modalEl.querySelector("#closeConfirmYes");
    const noBtn = modalEl.querySelector("#closeConfirmNo");

    yesBtn.addEventListener("click", () => {
        modal.close();
        modal.destroy();
        closeTab(path);
    });

    noBtn.addEventListener("click", () => {
        modal.close();
        modal.destroy();
    });

    saveBtn.addEventListener("click", async () => {
        const rec = tabsByPath.get(path);
        if (rec) {
            const isNew = rec.new;
            if (isNew) {
                const saveNewFileRes = await electronAPI.askToSaveNewFile({
                    filename: path,
                    content: rec.editor.getValue()
                });
                if (saveNewFileRes.success) {
                    const newPath = saveNewFileRes.path;
                    const newName = newPath.split(/[\\/]/).pop();
                    rec.new = false;
                    rec.tabEl.classList.remove("not-saved");
                    updateTabPath(path, newPath, newName);
                }
            } else {
                const saveStatus = await window.electron.saveFile(path, rec.editor.getValue());
                if (saveStatus.success) {
                    rec.tabEl.classList.remove("not-saved");
                }
            }
        }
        modal.close();
        modal.destroy();
        closeTab(path);
    });

    modal.open();
}

export function closeTab(path) {
    const rec = tabsByPath.get(path);
    if (!rec) return;

    const { tabEl, editor, paneEl, id } = rec;

    dropLive(path);
    cancelAutosave(path);
    window.electron.unwatchFile?.(path);

    const state = {
        content: getRecContent(rec),
        cursor: rec.hibernated ? rec.hibernated.cursor : editor.getCursorPosition(),
        scrollTop: rec.hibernated ? rec.hibernated.scrollTop : editor.getScrollTop(),
        when: Date.now()
    };
    recentlyClosed.set(path, state);

    destroyCodeContextMenu();

    try { editor.destroy(); } catch (_) { }

    if (paneEl && paneEl.parentNode) paneEl.parentNode.removeChild(paneEl);

    const next = tabEl.nextElementSibling?.classList.contains("code-tab") ? tabEl.nextElementSibling : null;
    const prev = tabEl.previousElementSibling?.classList.contains("code-tab") ? tabEl.previousElementSibling : null;
    const toActivate = next || prev;

    tabEl.remove();
    tabsByPath.delete(path);
    setFileDiagnostics(path, null);
    codeContextMenuPerTab.delete(path);
    if (previewTabPath === path) previewTabPath = null;

    const stillHas = !!tabsBar.querySelector(".code-tab");
    if (!stillHas) {
        setFooterToolsDisabled(false);
        enableSave();
        startScreen?.classList.remove("hidden");
        toggleCodeFooter(false)
        tabsBar.classList.add("hidden");
        currentPath = null;

        const codeStructureEl = document.querySelector(".code-structure")
        if (codeStructureEl) {
            codeStructureEl.innerHTML = `<span gls="editor.nocontext">${GLS.initLocal().get("editor.nocontext")}</span>`
        }

        setAppTitle()
    } else if (toActivate) {
        activateTab(toActivate);
    }

    pruneRecentlyClosed();
}

const RECENTLY_CLOSED_MAX_COUNT = 30;
const RECENTLY_CLOSED_MAX_CHARS = 3_000_000;

function pruneRecentlyClosed() {
    const byOldest = () => [...recentlyClosed.entries()].sort((a, b) => a[1].when - b[1].when);

    while (recentlyClosed.size > RECENTLY_CLOSED_MAX_COUNT) {
        recentlyClosed.delete(byOldest()[0][0]);
    }

    let totalChars = 0;
    for (const [, state] of recentlyClosed) totalChars += state.content ? state.content.length : 0;

    while (totalChars > RECENTLY_CLOSED_MAX_CHARS && recentlyClosed.size > 1) {
        const [oldestPath, oldestState] = byOldest()[0];
        totalChars -= oldestState.content ? oldestState.content.length : 0;
        recentlyClosed.delete(oldestPath);
    }
}

export function promotePreview(path) {
    if (previewTabPath !== path) return;
    const rec = tabsByPath.get(path);
    if (!rec) return;
    rec.isPreview = false;
    rec.tabEl.classList.remove("preview");
    previewTabPath = null;
}

export async function reopenLastClosed() {
    if (!recentlyClosed.size) return;
    const [path, state, settings] = [...recentlyClosed.entries()].sort((a, b) => b[1].when - a[1].when)[0];
    const extension = (path.split(".").pop() || "").toLowerCase();
    const name = path.split(/[\\/]/).pop();

    let content = state.content;
    if (!isUnreadableFile(extension)) {
        try {
            const disk = await window.electron.readFileContent(path);
            if (typeof disk === "string") content = disk;
        } catch (_) { }
    }

    openTab(path, content, extension, name, path, false, settings);
}

function toFileUrl(filePath) {
    const normalized = filePath.replace(/\\/g, "/");
    if (/^[a-z][a-z0-9+.-]+:\/\//i.test(normalized)) return normalized;

    const encoded = normalized
        .split("/")
        .map((segment, i) => (i === 0 && /^[a-z]:$/i.test(segment)) ? segment : encodeURIComponent(segment))
        .join("/");

    return encoded.startsWith("/") ? `file://${encoded}` : `file:///${encoded}`;
}

function renderImageView(pane, realPath) {
    const view = document.createElement("div");
    view.className = "code-image-view";
    view.innerHTML = `<img src="${escapeHtml(toFileUrl(realPath))}" alt="${escapeHtml(realPath.split(/[\\/]/).pop())}" decoding="async" draggable="false">`;
    pane.appendChild(view);
    bindImageZoomHandlers();
}

const footerEl = document.querySelector(".code-footer");

function setFooterToolsDisabled(disabled) {
    footerEl?.classList.toggle("tools-disabled", disabled);
}

export function activateTab(tabEl) {
    if (!tabEl) return;
    const id = tabEl.getAttribute("data-id");
    const realPath = tabEl.getAttribute("data-path");
    if (!id || !realPath) return;

    destroyCodeContextMenu();

    tabsBar.querySelectorAll(".code-tab").forEach(t => t.classList.remove("active"));
    editorWrapper.querySelectorAll(".code").forEach(c => c.classList.remove("active-pane"));

    tabEl.classList.add("active");
    const pane = document.getElementById(id);
    if (!pane) return;

    pane.classList.add("active-pane");
    currentPath = realPath;

    const rec = tabsByPath.get(realPath);
    if (!rec) return;

    const editor = rec.editor;
    if (!editor) return;

    if (!isNonText(rec)) {
        restoreRec(rec);
        touchLive(realPath);
    }

    bindEditorBtns(editor, { fileName: rec.fileName })
    bindCodeTools({ editor: editor, extension: rec.extension })
    initCodeContextMenu(realPath, rec.pathContext, editor)
    setCurrentLanguage(editor.languageLabel, { editor: editor })

    document.querySelectorAll(".explorer-elements .file").forEach(file => {
        file.classList.toggle("active", file.getAttribute("data-path") === realPath);
    });

    startScreen?.classList.add("hidden");
    toggleCodeFooter(true)
    tabsBar.classList.remove("hidden");

    const ext = (realPath.split(".").pop() || "").toLowerCase();

    if (rec && rec.language) {
        updateVisibleOnElements(ext, rec.language);
    }

    if (isNonText(rec)) disableSave();
    else enableSave();
    setFooterToolsDisabled(isNonText(rec));
}

function bindEditorBtns(editor, properties = {}) {
    let buttonWrapper = document.querySelector(".code-footer:not(.structure)")
    if (!buttonWrapper) return;

    let copyBtn = buttonWrapper.querySelector("#code-copy")
    let codeSnippet = buttonWrapper.querySelector("#code-snippet")

    if (copyBtn) copyBtn.replaceWith(copyBtn.cloneNode(true))
    if (codeSnippet) codeSnippet.replaceWith(codeSnippet.cloneNode(true))

    copyBtn = buttonWrapper.querySelector("#code-copy")
    codeSnippet = buttonWrapper.querySelector("#code-snippet")

    if (copyBtn) {
        copyBtn.addEventListener("click", () => {
            navigator.clipboard.writeText(editor.getValue())

            createNotify(
                {
                    icon: "content_copy",
                    title: "Text copied",
                    content: "Text copied to clipboard!"
                }
            )
        })
    }

    if (codeSnippet) {
        codeSnippet.addEventListener("click", () => {
            const currentMode = editor.currentLanguageId()
            const currentTheme = editor.getTheme()

            const captureWrapper = document.createElement("div")
            captureWrapper.classList.add("code-snippet__wrapper")
            captureWrapper.innerHTML = `
                <div id="title-wrapper">
                    <div id="fake-controls">
                        <div></div>
                        <div></div>
                        <div></div>
                    </div>
                    <div id="title">${properties.fileName}</div>
                    <div id="language">${capitilize(currentMode.substr(currentMode.lastIndexOf('/') + 1))}</div>
                </div>
                <div id="code-snippet-area"></div>
            `

            let value = null;
            const selectedText = editor.getSelectedText();

            if (selectedText.length > 0) {
                value = selectedText
            }
            else {
                value = editor.getValue()
            }

            const captureArea = captureWrapper.querySelector("#code-snippet-area")
            captureArea.id = "code-snippet-area"

            document.body.appendChild(captureWrapper)

            const captureCodeMirrorView = window.CodeMirror.create(
                captureArea,
                {
                    value: value
                }
            )

            const captureEditor = new EditorAdapter(captureCodeMirrorView)
            captureEditor.setLanguage(currentMode);
            captureEditor.setTheme(currentTheme);

            captureEditor.scrollPastEnd(0);
            captureEditor.setMaxLines(Infinity);
            captureEditor.wordWrap(true);
            captureEditor.readOnly(true)

            const flashEl = document.createElement("div")
            flashEl.classList.add("ace-flash", "hidden")

            captureWrapper.style.zIndex = -1
            captureWrapper.style.display = "block"

            setTimeout(() => {
                captureEditor.tools.toBlob(captureWrapper, {
                    pixelRatio: 5
                }).then(async blob => {
                    // flash animation
                    editor.dom.appendChild(flashEl);

                    flashEl.classList.remove("hidden");

                    setTimeout(() => {
                        flashEl.classList.add("hidden");
                        flashEl.addEventListener("transitionend", () => {
                            flashEl.remove();
                        }, { once: true });
                    }, 100);
                    //

                    await navigator.clipboard.write([
                        new ClipboardItem({
                            "image/png": blob
                        })
                    ]);

                    createNotify({
                        icon: "image",
                        title: "Screenshot taken!",
                        content: "Screenshot taken and copied to your clipboard"
                    });

                    captureWrapper.style.zIndex = 0
                    captureWrapper.style.display = "none"
                    // captureWrapper.remove()
                });
            }, 100);
        })
    }
}

export function closeAllTabs() {
    const paths = Array.from(tabsByPath.keys());

    for (const path of paths) {
        closeTab(path);
    }
}

const codeConsoleBtn = document.querySelector("#code-console");
if (codeConsoleBtn) {
    codeConsoleBtn.addEventListener("click", async (e) => {
        e.preventDefault()

        const globalTerminalWindow = new BottomWindow("globalTerminal", { title: "Terminal" })
        globalTerminalWindow.show()
        globalTerminalWindow.autoScrollBottom()
        globalTerminalWindow.win.classList.add("console")

        const rootPath = window.__pathContext?.rootPath
        if (rootPath) {
            new Console(globalTerminalWindow, rootPath)
        } else if (currentPath) {
            new Console(globalTerminalWindow, currentPath)
        } else {
            const pcInfo = await window.electron.getUserPcInfo()
            new Console(globalTerminalWindow, pcInfo.homedir)
        }
    });
}

export function closeFolder() {
    closeAllTabs();

    stopFsWatch();

    const filesPanel = document.querySelector('.explorer-elements[data-tab="files"]');
    if (filesPanel) {
        filesPanel.innerHTML = `
            <div class="explorer-elements__files-empty">
                <span gls="explorer.emptyBeforeIcon"></span>
                <span class="material-symbols-rounded outline">folder_open</span>
                <span gls="explorer.emptyAfterIcon"></span>
            </div>
        `;
    }

    if (window.__pathContext) {
        Object.keys(window.__pathContext).forEach(k => delete window.__pathContext[k]);
    }

    setTabName("Explorer");
    setAppTitle();
}
