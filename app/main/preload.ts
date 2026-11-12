import { EditOrgData, RunPythonPayload, SaveContentPayload } from "./payloads";

const { contextBridge, ipcRenderer, webUtils } = require('electron');

let isRegisteredCustomLanguageRegistration = false;

const ALLOWED_LISTENER_CHANNELS = new Set(["auth-msg"]);

const isPlainData = (value: any): boolean => {
    if (value === null) return true;
    const type = typeof value;
    if (type === "string" || type === "number" || type === "boolean") return true;
    if (type !== "object") return false;
    if (Array.isArray(value)) return true;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
};

const validatePayload = (value: any, depth = 0): boolean => {
    if (depth > 8) return false;
    if (value === null) return true;
    const type = typeof value;
    if (type === "string" || type === "number" || type === "boolean") return true;
    if (type !== "object") return false;
    if (Array.isArray(value)) {
        if (value.length > 1000) return false;
        return value.every((item) => validatePayload(item, depth + 1));
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
    const keys = Object.keys(value);
    if (keys.length > 100) return false;
    return keys.every((key) => validatePayload(value[key], depth + 1));
};

contextBridge.exposeInMainWorld('electron', {
    readDirTree: (rootPath: any, options = {}) => ipcRenderer.invoke('readDirTree', rootPath, options),
    readFileContent: (filePath: any, encoding = 'utf8') => ipcRenderer.invoke('readFileContent', filePath, encoding),
    getUserPcInfo: () => ipcRenderer.invoke("get-user-pc-info"),
    getPackageData: () => ipcRenderer.invoke("get-package-data"),
    getLocalBugsData: () => ipcRenderer.invoke("get-local-bugs-data"),
    getAppIcons: () => ipcRenderer.invoke("get-app-icons"),
    getAppIcon: () => ipcRenderer.invoke("get-app-icon"),
    getAllLanguages: () => ipcRenderer.invoke("get-all-languages"),
    getAllLanguagesJSON: () => ipcRenderer.invoke("get-all-languages-json"),
    getUserToken: () => ipcRenderer.invoke("get-user-token"),
    getUsedLanguagesByPath: (path: any) => ipcRenderer.invoke("get-used-languages-by-path", path),
    getExtensionsDir: () => ipcRenderer.invoke("get-extensions-dir"),

    requestAddBug: (params: any) => ipcRenderer.invoke("request-add-bug", params),
    requestMakeVerifyBug: (params: any) => ipcRenderer.invoke("request-make-verify-bug", params),
    requestGetYourOrgColleagues: () => ipcRenderer.invoke("request-get-your-org-colleagues"),
    createOrganization: (params: any) => ipcRenderer.invoke("create-organization", params),
    requestExploreOrganizations: () => ipcRenderer.invoke("get-explore-organizations"),
    requestRecoveryCode: (email: string) => ipcRenderer.invoke("request-recovery-code", email),
    verifyRecoveryCode: (email: string, code: string) => ipcRenderer.invoke("verify-recovery-code", email, code),
    resetPassword: (recoveryToken: string, newPassword: string) => ipcRenderer.invoke("reset-password", recoveryToken, newPassword),

    createNotification: (data: any) => ipcRenderer.send("spawn-notification", data),
    createSystemNotification: (data: any) => ipcRenderer.send("spawn-system-notification", data),

    saveFile: (path: string, content: string) => ipcRenderer.invoke("save-file", path, content),

    setNonAccountMode: (value: boolean) => ipcRenderer.invoke("set-non-account-mode", value),
    setAppTitle: (title: string) => ipcRenderer.send("set-app-title", title),

    askToSaveNewFile: (properties: SaveContentPayload) => ipcRenderer.invoke("ask-to-save-content", properties),

    getCurrentUserDataFromAPI: () => ipcRenderer.invoke("get-user-data-from-api"),
    getUser: (userid: number) => ipcRenderer.invoke("get-user", userid),
    getOrgDataFromAPI: (orgid: number) => ipcRenderer.invoke("get-org-data-from-api", orgid),
    removeOrg: (orgid: number) => ipcRenderer.invoke("remove-org", orgid),
    joinOrg: (inviteCode: string) => ipcRenderer.invoke("join-org", inviteCode),
    resetOrgInviteCode: (orgid: number) => ipcRenderer.invoke("reset-org-invite-code", orgid),
    uploadOrgAvatar: (orgid: number) => ipcRenderer.invoke("upload-org-avatar", orgid),
    setOrgGithubRepos: (orgid: number, repos: object) => ipcRenderer.invoke("set-github-repos", orgid, repos),
    searchOrg: (query: string) => ipcRenderer.invoke("search-orgs", query),
    editOrg: (orgid: number, editData: EditOrgData) => ipcRenderer.invoke("edit-org", orgid, editData),

    close: () => ipcRenderer.send("close"),
    setWindowBackground: (color: string) => ipcRenderer.send("set-window-background", color),
    minimize: () => ipcRenderer.send("minimize"),
    maximize: () => ipcRenderer.send("fullscreen"),
    getAllIcons: () => ipcRenderer.invoke("get-all-app-icons"),
    getAllFilenamesIcons: () => ipcRenderer.invoke("get-all-filenames-app-icons"),

    login: (email: string, password: string) => ipcRenderer.invoke("login", email, password),
    register: (username: string, email: string, password: string, passwordConfirm: string) => ipcRenderer.invoke("register", username, email, password, passwordConfirm),
    isLoggedIn: () => ipcRenderer.invoke("is-logged-in"),
    logout: () => ipcRenderer.invoke("logout"),

    updateLocalAppData: (data: any) => ipcRenderer.send("update-local-app-data", data),
    reload: () => ipcRenderer.send("reload"),
    goOffline: () => ipcRenderer.send("goOffline"),

    openInBrowser: (url: string) => ipcRenderer.invoke("open-in-browser", url),
    revealInFileExplorer: (path: string) => ipcRenderer.invoke("reveal-in-file-explorer", path),
    createFile: (path: string) => ipcRenderer.invoke("create-file", path),
    createFolder: (path: string) => ipcRenderer.invoke("create-folder", path),
    renamePath: (oldPath: string, newPath: string) => ipcRenderer.invoke("rename-path", oldPath, newPath),

    setLocal: (data: any) => ipcRenderer.invoke("set-local", data),
    getLocal: () => ipcRenderer.invoke("get-app-local"),

    watchFolder: (rootPath: string) => ipcRenderer.send("watch-folder", rootPath),
    unwatchFolder: () => ipcRenderer.send("unwatch-folder"),
    onExplorerFsChange: (callback: any) => {
        const listener = (_event: any, data: any) => callback(data)
        ipcRenderer.on("explorer-fs-change", listener)
        return () => ipcRenderer.removeListener("explorer-fs-change", listener)
    },
    watchFile: (filePath: string) => ipcRenderer.send("watch-file", filePath),
    unwatchFile: (filePath: string) => ipcRenderer.send("unwatch-file", filePath),
    onOpenFileChange: (callback: any) => {
        const listener = (_event: any, data: any) => callback(data)
        ipcRenderer.on("open-file-change", listener)
        return () => ipcRenderer.removeListener("open-file-change", listener)
    },

    githubOAuthStart: () => ipcRenderer.invoke("github-oauth-start"),
    githubOAuthPoll: (deviceCode: string) => ipcRenderer.invoke("github-oauth-poll", deviceCode),
    githubOAuthGetUser: () => ipcRenderer.invoke("github-oauth-get-user"),
    githubOAuthDisconnect: () => ipcRenderer.invoke("github-oauth-disconnect"),

    gitlabOAuthStart: () => ipcRenderer.invoke("gitlab-oauth-start"),
    gitlabOAuthPoll: (deviceCode: string) => ipcRenderer.invoke("gitlab-oauth-poll", deviceCode),
    gitlabOAuthGetUser: () => ipcRenderer.invoke("gitlab-oauth-get-user"),
    gitlabOAuthDisconnect: () => ipcRenderer.invoke("gitlab-oauth-disconnect"),

    requestFile: () => ipcRenderer.invoke("request-file-open"),
    requestFolder: () => ipcRenderer.invoke("request-folder-open"),

    getPathForFile: (file: File) => webUtils.getPathForFile(file),

    setSettings: (data: any) => ipcRenderer.invoke("set-settings", data),
    readSettings: () => ipcRenderer.invoke("read-settings"),

    runPython: (data: RunPythonPayload) => ipcRenderer.invoke("run-python-code", data),

    startLiveServer: (htmlPath: string) => ipcRenderer.invoke("start-live-server", htmlPath),
    stopLiveServer: () => ipcRenderer.invoke("stop-live-server"),

    onStatusUpdate: (callback: any) => ipcRenderer.on("status-update", callback),

    initTerminal: (data: any) => ipcRenderer.send("terminal-init", data),
    resizeTerminal: (data: { cols: number; rows: number }) => ipcRenderer.send("terminal-resize", data),
    sendCommand: (data: any) => ipcRenderer.send("terminal-command", data),
    sendInput: (input: any) => ipcRenderer.send("terminal-input", input),
    killProcess: () => ipcRenderer.send("terminal-kill"),
    cleanupTerminal: () => ipcRenderer.send("terminal-cleanup"),
    onCommandResult: (callback: any) => {
        const listener = (event: any, result: any) => callback(result)
        ipcRenderer.on("terminal-result", listener)
        return () => ipcRenderer.removeListener("terminal-result", listener)
    },

    requestExtensions: () => ipcRenderer.invoke("request-extensions"),
    requestExtension: (name: string) => ipcRenderer.invoke("request-extension", name),
    createDebuggerWindow: () => ipcRenderer.invoke("create-debugger-window"),
    loadExtensionModule: (name: string, version: string) => ipcRenderer.invoke("load-module", name, version),

    readFile: (path: string, parentPath: string) => ipcRenderer.invoke("read-file", path, parentPath),

    removeByPath: (path: string) => ipcRenderer.invoke("remove-by-path", path),

    sendDebuggerData: (data: any) => ipcRenderer.send("debugger-data", data),
    onDebuggerReady: () => {
        return new Promise((resolve) => {
            const handler = (_: any, args: any[]) => {
                resolve(args)
                ipcRenderer.removeListener("debugger-ready", handler)
            }

            ipcRenderer.on("debugger-ready", handler)
        })
    },
    mainReady: () => ipcRenderer.send("main-ready"),

    getPython: () => ipcRenderer.invoke("get-python-info"),
    getDirname: () => ipcRenderer.invoke("get-dirname"),
    getPlatform: () => ipcRenderer.invoke("get-platform"),

    typescriptDiagnostic: (code: string, language?: string) => ipcRenderer.invoke("typescript-diagnostic", code, language),
    javascriptDiagnostic: (code: string, language?: string) => ipcRenderer.invoke("javascript-diagnostic", code, language),
    javascriptAST: (code: string, language?: string) => ipcRenderer.invoke("javascript-ast", code, language),
    typescriptAST: (code: string, language?: string) => ipcRenderer.invoke("typescript-ast", code, language),
    golangAST: (code: string) => ipcRenderer.invoke("golang-ast", code),
    pythonAST: (code: string) => ipcRenderer.invoke("python-ast", code),
    jsonDiagnostic: (code: string) => ipcRenderer.invoke("json-diagnostic", code),
    jsonAST: (code: string) => ipcRenderer.invoke("json-ast", code),
    yamlDiagnostic: (code: string) => ipcRenderer.invoke("yaml-diagnostic", code),
    yamlAST: (code: string) => ipcRenderer.invoke("yaml-ast", code),
    tsTypeCheck: (code: string, filePath: string) => ipcRenderer.invoke("ts-type-check", code, filePath),
    tsQuickInfo: (code: string, filePath: string, offset: number) => ipcRenderer.invoke("ts-quick-info", code, filePath, offset),
    tsUnused: (code: string, filePath: string) => ipcRenderer.invoke("ts-unused", code, filePath),

    sendCodeSuggestRequest: (data: any) => ipcRenderer.send("code-suggest-request", data),
    onCodeSuggestResult: (callback: any) => {
        const listener = (_event: any, result: any) => callback(result);
        ipcRenderer.on("code-suggest-result", listener);
        return () => ipcRenderer.removeListener("code-suggest-result", listener);
    },

    // for extensions

    ext: {
        ui: {
            theme: {
                onRegister: (callback: any) => 
                    ipcRenderer.on("new-theme-register", (event: string, name: string, data: any) => callback(name, data)),
            },
            css: {
                onLoad: (callback: any) => 
                    ipcRenderer.on("load-css", (event: any, name: any, content: any) => callback(name, content)),
            },
            element: {
                onCreate: (callback: any) => 
                    ipcRenderer.on("extension-create-element", (event: any, data: object) => callback(data)),
                onMod: (callback: any) => 
                    ipcRenderer.on("extension-mod-element", (event: any, data: object) => callback(data)),
                sendTo: (data: object) => 
                    ipcRenderer.send("extension-send-element", data)
            }
        },
        editor: {
            language: {
                register: (data: any) =>
                    ipcRenderer.send("language-register", data),
                onRegister: (callback: any) => 
                    ipcRenderer.on("on-language-register", (event: any, data: any) => callback(data)),
                onIconsRegister: (callback: any) => 
                    ipcRenderer.on("new-language-icons-register", (event: any, data: any) => callback(data)),
                onChangeHLRules: (callback: any) => 
                    ipcRenderer.on("on-editor-change-new-hl-rules", (event: any, data: any) => callback(data)),
            },
            api: {
                onReplace: (callback: any) => 
                    ipcRenderer.on("editor-api-replace", (event: any, data: any) => callback(data)),  
            },
            dir: {
                onIconsRegister: (callback: any) => 
                    ipcRenderer.on("new-dir-icon-register", (event: any, data: any) => callback(data)),
            },
            docs: {
                register: (data: any) =>
                    ipcRenderer.send("docs-register", data),
                onRegister: (callback: any) => 
                    ipcRenderer.on("new-documentation-register", (event: any, data: any) => callback(data)),
            },
            filenames: {
                register: (data: any) =>
                    ipcRenderer.send("filenames-register", data),
                onRegister: (callback: any) =>
                    ipcRenderer.on("new-filenames-register", (event: any, data: any) => callback(data)),
            },
            fileExtensions: {
                register: (data: any) =>
                    ipcRenderer.send("file-extensions-register", data),
                onRegister: (callback: any) =>
                    ipcRenderer.on("new-file-extensions-register", (event: any, data: any) => callback(data)),
            },
            templates: {
                register: (data: any) =>
                    ipcRenderer.send("templates-register", data),
                onRegister: (callback: any) =>
                    ipcRenderer.on("new-templates-register", (event: any, data: any) => callback(data)),
            }
        },
        app: {
            onNotification: (callback: any) => 
                ipcRenderer.on("extension-notification", (event: any, name: any, data: any) => callback(name, data)),
            onLog: (callback: any) => 
                ipcRenderer.on("extension-log", (event: any, data: any) => callback(data)),
            onAudioPlay: (callback: any) => 
                ipcRenderer.on("extension-play-sound", (event: any, data: any) => callback(data)),
            onLocalizationRegister: (callback: any) =>
                ipcRenderer.on("extension-localization-register", (event: any, data: any) => callback(data)),
        }
    },

    runExtension: (code: string, permissions: object, meta: object) => ipcRenderer.invoke("run-extension", code, permissions, meta),
    
    onCustomLanguageRegistration: () => {
        return new Promise((resolve) => {
            if (isRegisteredCustomLanguageRegistration) {
                resolve(null)
                return
            }

            ipcRenderer.once("custom-language-registered", () => {
                isRegisteredCustomLanguageRegistration = true
                resolve(null)
            })
        })
    },
    sendCustomLanguageRegistrationReady: () => {
        ipcRenderer.send("custom-language-registration-ready")
    },
    
    triggers: {
        sendFileOpened: (data: any) => ipcRenderer.send("file-opened-event", data),
        sendEditorChanged: (data: any) => ipcRenderer.send("editor-changed-event", data),
        sendEditorClicked: (data: any) => ipcRenderer.send("editor-clicked-event", data),
    },

    // 

    onAuthMsg: (callback: any) => ipcRenderer.on("auth-msg", (event: any, data: any) => callback(data)),
    sendAuthMsg: (data: any) => ipcRenderer.send("auth-msg", data),
    
    on: (event: any, msg: any) => {
        throw new Error(`[preload] Direct IPC subscription is not allowed. Use oncb with an allowed channel. Received: ${String(event)}`)
    },
    oncb: (event: any, cb: any) => {
        if (typeof event !== "string" || !ALLOWED_LISTENER_CHANNELS.has(event)) {
            throw new Error(`[preload] Subscribing to IPC channel "${String(event)}" is not allowed`)
        }
        if (typeof cb !== "function") {
            throw new Error("[preload] oncb expects a callback function")
        }

        const listener = (_: any, data: any) => {
            if (!isPlainData(data) || !validatePayload(data)) {
                return
            }
            cb(data)
        }

        ipcRenderer.on(event, listener)
        return () => ipcRenderer.removeListener(event, listener)
    },
});
