(() => {
  const opts = window.__EZ_STUB__ ?? {};
  let nextId = 1;
  const callbacks = new Map();

  const answers = {
    get_startup_args: () => ({ filePath: opts.startupFile ?? null, shouldPrint: false, unsaved: false }),
    get_page_count: () => opts.pages ?? 1,
    can_print_html_to_pdf: () => opts.canPrintHtml ?? false,
    list_system_fonts: () => opts.fonts ?? [],
    open_for_display: () => ({ annotations: opts.annotations ?? [], workingCopy: false }),
    strip_annotation_streams: () => false,
    redact_pages: () => [],
    temp_tag: () => "visual",
    is_default_pdf_reader: () => opts.defaultReader ?? true,
    quick_look_state: () => ({ available: true, enabled: true }),
    check_for_update: () => ({ current: "1.0.0", latest: "1.0.0", upToDate: true, channel: "installer" }),
    check_pdf_association: () => true,
    inspect_pdf_signatures: () => [],
    list_printers: () => ({ printers: [], defaultPrinter: "" }),
    printer_sheet: ({ orientation }) => (orientation === "landscape"
      ? { width: 842, height: 595, left: 12, top: 12, right: 12, bottom: 12 }
      : { width: 595, height: 842, left: 12, top: 12, right: 12, bottom: 12 }),
    ocr_languages: () => [{ tag: "en-US", name: "English" }],
    existing_files: () => [],
    estimate_compression: () => ({ originalBytes: 13000000, losslessBytes: 12300000, balancedBytes: 4300000, maximumBytes: 2300000 }),
    saved_folders: () => opts.folders ?? [],
    save_folder: ({ path }) => (opts.tree?.[path] ? { path, name: path.split("/").pop() } : null),
    list_folder: ({ path }) => (opts.tree?.[path] ?? []).map((n) => ({ name: n.replace("/", ""), path: `${path}/${n.replace("/", "")}`, folder: n.endsWith("/") })),
    list_recoveries: () => opts.recoveries ?? [],
    restore_recovery: () => opts.recovered,
    open_pages_dialog: () => [],
    open_document_dialog: () => null,
    open_documents_dialog: () => [],
    save_pdf_dialog: () => null,
    "plugin:path|resolve_directory": () => "/tmp",
    "plugin:path|basename": (a) => String(a.path).split(/[\\/]/).pop(),
    "plugin:path|dirname": (a) => String(a.path).replace(/[\\/][^\\/]*$/, ""),
    "plugin:path|extname": (a) => (String(a.path).match(/\.([^.\\/]+)$/) ?? [, ""])[1],
    "plugin:path|join": (a) => a.paths.join("/"),
    "plugin:path|normalize": (a) => a.path,
    "plugin:path|resolve": (a) => a.paths.join("/"),
    "plugin:path|is_absolute": (a) => String(a.path).startsWith("/"),
    "plugin:event|listen": () => nextId++,
    "plugin:window|is_maximized": () => false,
    "plugin:window|is_fullscreen": () => false,
    "plugin:window|scale_factor": () => 1,
    "plugin:window|inner_size": () => ({ width: innerWidth, height: innerHeight }),
    "plugin:window|outer_size": () => ({ width: innerWidth, height: innerHeight }),
    "plugin:window|current_monitor": () => null,
  };

  let voice = null;
  const secondsOf = opts.secondsPerSentence ?? 0.6;
  window.__EZ_SPOKEN__ = [];
  Object.assign(answers, {
    read_aloud_available: () => opts.readAloud ?? false,
    start_voice: ({ messages }) => { voice = messages; },
    stop_voice: () => { voice = null; },
    say: ({ id, language, voice: name, text }) => {
      window.__EZ_SPOKEN__.push({ language, voice: name, text });
      let end = 0;
      voice?.onmessage({ type: "words", id, ends: text.split(" ").map((word) => (end += word.length + 1)) });
      const sound = new ArrayBuffer(4 + Math.round(secondsOf * 24_000) * 2);
      new DataView(sound).setUint32(0, id, true);
      if (opts.voiceLevel) new Int16Array(sound, 4).forEach((_, i, pcm) => { pcm[i] = Math.sin(i / 20) * opts.voiceLevel * 32_767; });
      voice?.onmessage(sound);
      voice?.onmessage({ type: "done", id });
    },
  });

  window.__EZ_QUESTIONS__ = [];
  answers["plugin:dialog|message"] = ({ message }) => { window.__EZ_QUESTIONS__.push(message); return opts.systemAnswers?.shift() ?? "No"; };

  let stopExport = null;
  window.__EZ_AUDIO__ = [];
  Object.assign(answers, {
    save_as_dialog: ({ suggested }) => (opts.cancelSave ? null : `/docs/${suggested}`),
    export_audio: async ({ job, output, progress }) => {
      window.__EZ_AUDIO__.push({ ...job, output });
      let stopped = false;
      stopExport = () => { stopped = true; };
      for (let i = 1; i <= job.sentences.length && !stopped; i++) {
        await new Promise((done) => setTimeout(done, opts.exportDelay ?? 5));
        if (opts.exportStopsAt !== i) progress.onmessage(i);
        else await new Promise((done) => { stopExport = () => { stopped = true; done(); }; });
      }
      if (stopped) throw { code: "cancelled", detail: "stopped" };
      if (opts.exportFails) throw { code: "other", detail: opts.exportFails };
      return opts.exportSkips ?? 0;
    },
    stop_audio_export: () => stopExport?.(),
  });

  window.__EZ_CALLS__ = [];
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    plugins: {},
    transformCallback(cb, once) {
      const id = nextId++;
      callbacks.set(id, (x) => { if (once) callbacks.delete(id); return cb?.(x); });
      return id;
    },
    unregisterCallback(id) { callbacks.delete(id); },
    runCallback(id, data) { callbacks.get(id)?.(data); },
    callbacks,
    async invoke(cmd, args = {}) {
      window.__EZ_CALLS__.push(cmd);
      const answer = answers[cmd];
      return answer ? answer(args) : null;
    },
    convertFileSrc(path) {
      return `/__fixtures__/${encodeURIComponent(String(path).split(/[\\/]/).pop())}`;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
})();
