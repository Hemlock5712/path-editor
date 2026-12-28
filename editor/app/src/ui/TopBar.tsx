// The window's top bar: the project menu (files, help, docs), the path being worked on, the pages, and undo,
// search, the docs and Save. What the app last did is read out to screen readers here; everyone else sees it as a toast.

import { BarChart3, BookOpen, CircleHelp, Download, FilePlus2, FolderOpen, Redo2, Search, Undo2, Upload } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { canOpenFolders } from "../io/files.ts";
import { isDirty, redo, undo } from "../state/editor.ts";
import { loadUpdate, update } from "../state/update.ts";
import { downloadZip, newProject, openFolder, openUpload, save, session } from "../state/session.ts";
import { useStore } from "../state/store.ts";
import { setPage, ui, type Page } from "../state/ui.ts";
import { openDocs } from "./commands.ts";
import { IconButton, Popover } from "./controls.tsx";
import { PathPicker } from "./editor/PathMenu.tsx";
import { useEditor } from "./panels/common.tsx";

const PAGES: readonly { page: Page; label: string; tip: string; testId: string }[] = [
  { page: "editor", label: "Draw", tip: "Draw the paths and watch the robot drive them", testId: "page-editor" },
  { page: "plan", label: "Plan", tip: "Find the fastest cycles and autos, by yourself or with Claude", testId: "page-plan" },
  { page: "telemetry", label: "Review", tip: "The live robot, and its runs against the plan", testId: "page-telemetry" },
  { page: "settings", label: "Robot", tip: "The robot, the field and the settings|Ctrl+,", testId: "settings" },
];

function ProjectMenu() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const files = useStore(session, (s) => s.files);
  const item = (label: string, icon: ReactNode, run: () => void, extra: { testId?: string; shortcut?: string; disabled?: boolean } = {}) => (
    <button
      type="button"
      className="menu-item"
      disabled={extra.disabled}
      data-testid={extra.testId}
      onClick={() => {
        setOpen(false);
        run();
      }}
    >
      {icon}
      {label}
      {extra.shortcut && <kbd>{extra.shortcut}</kbd>}
    </button>
  );
  return (
    <>
      <button ref={button} type="button" className="brand" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="project-menu">
        <strong>Myelin</strong>
        <span className="project-name" data-testid="project-name" data-tip={files ? `Robot project: ${files.label}` : "Not saved to a robot project yet"}>
          {files ? files.label : "unsaved project"}
        </span>
      </button>
      <input
        ref={upload}
        type="file"
        className="sr-only"
        aria-label="Upload a robot project folder"
        tabIndex={-1}
        webkitdirectory=""
        multiple
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) void openUpload(e.target.files);
          e.target.value = "";
        }}
      />
      <Popover anchor={button} open={open} close={() => setOpen(false)} width={270} label="Project">
        {item("Open a robot project…", <FolderOpen size={16} />, () => void openFolder(), { testId: "open-folder", shortcut: "Ctrl+O", disabled: !canOpenFolders() })}
        {item("Upload a project folder…", <Upload size={16} />, () => upload.current?.click())}
        {item("Download as a zip", <Download size={16} />, downloadZip)}
        {item("New project", <FilePlus2 size={16} />, newProject)}
        <div className="menu-sep" role="separator" />
        {item("Quick start and shortcuts", <CircleHelp size={16} />, () => ui.set({ helpOpen: true }), { testId: "help", shortcut: "?" })}
        {item("Library documentation", <BookOpen size={16} />, openDocs, { testId: "docs" })}
        {item("How Myelin compares", <BarChart3 size={16} />, () => setPage("bench"), { testId: "page-bench" })}
      </Popover>
    </>
  );
}

export function TopBar() {
  const dirty = useEditor(isDirty);
  const newer = useStore(update, (s) => s.ready);
  const writable = useStore(session, (s) => s.writable);
  const page = useStore(ui, (s) => s.page);
  const status = useEditor((s) => s.status);
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const undoLabel = useEditor((s) => s.undoLabel);
  const redoLabel = useEditor((s) => s.redoLabel);
  return (
    <header className="topbar">
      <div className="topbar-side">
        <ProjectMenu />
        <PathPicker />
      </div>
      <nav className="page-tabs" role="tablist" aria-label="Pages">
        {PAGES.map((p) => (
          <button key={p.page} type="button" role="tab" className="page-tab" aria-selected={page === p.page} data-tip={p.tip} onClick={() => setPage(p.page)} data-testid={p.testId}>
            {p.label}
          </button>
        ))}
      </nav>
      <div className="topbar-side end">
        <IconButton label={undoLabel ? `Undo ${undoLabel}` : "Undo"} shortcut="Ctrl+Z" onClick={undo} disabled={!canUndo} testId="undo">
          <Undo2 size={18} />
        </IconButton>
        <IconButton label={redoLabel ? `Redo ${redoLabel}` : "Redo"} shortcut="Ctrl+Y" onClick={redo} disabled={!canRedo} testId="redo">
          <Redo2 size={18} />
        </IconButton>
        <IconButton label="Search commands" shortcut="Ctrl+K" onClick={() => ui.set({ paletteOpen: true })} testId="open-palette">
          <Search size={18} />
        </IconButton>
        <button type="button" className="btn ghost docs" aria-label="Docs" data-tip="How to use Myelin and its robot code (opens in a new tab)" onClick={openDocs} data-testid="open-docs">
          <BookOpen size={18} />
          <span>Docs</span>
        </button>
        {newer && (
          <button type="button" className="btn update" data-tip="A newer Myelin is out: load it" onClick={loadUpdate} data-testid="update">
            Update
          </button>
        )}
        <button
          type="button"
          className={dirty ? "btn primary save" : "btn save"}
          data-tip={`${writable ? "Save to the robot project" : "Save"}${dirty ? "" : " (nothing has changed)"}|Ctrl+S`}
          onClick={() => void save()}
          data-testid="save"
        >
          Save
        </button>
      </div>
      <span role="status" aria-live="polite" className={status?.kind === "error" ? "sr-only status error" : "sr-only status"} data-testid="status">
        {status?.text ?? "Ready"}
      </span>
    </header>
  );
}
