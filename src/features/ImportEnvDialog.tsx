import { useRef, useState, type DragEvent } from "react";
import { api, type ImportExisting, type ImportResult, type ImportStatus, type Project } from "../lib/api";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Field } from "../ui/Field";
import { Icon } from "../ui/Icon";
import { Seg } from "../ui/Seg";
import { Tag } from "../ui/Tag";
import { useToast } from "../ui/Toast";

// Same limit as the Worker's IMPORT_TEXT_MAX, so a huge file fails here, not after upload.
const MAX_BYTES = 512_000;

interface Props {
  projects: Project[];
  /** Pre-selected project (by name) when importing from a project page. */
  defaultProject?: string | null;
  onClose: () => void;
  onImported: () => Promise<void>;
}

const EXISTING_OPTIONS = [
  ["skip", "Keep existing values"],
  ["overwrite", "Overwrite changed values"],
] as const;

const STATUS: Record<ImportStatus, { label: string; tone: "accent" | "neutral" | "outline" }> = {
  new: { label: "new", tone: "accent" },
  changed: { label: "will overwrite", tone: "neutral" },
  unchanged: { label: "already saved", tone: "outline" },
  skipped: { label: "exists, kept", tone: "outline" },
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Bulk-adds variables from a .env file: paste it or pick the file, preview what
 * each key will do (the Worker parses it and compares with what's saved, without
 * saving), then import everything in one atomic request. Values are never shown.
 */
export function ImportEnvDialog({ projects, defaultProject, onClose, onImported }: Props) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  // "" is personal (no project).
  const [projectId, setProjectId] = useState(() => projects.find((p) => p.name === defaultProject)?.id ?? "");
  const [existing, setExisting] = useState<ImportExisting>("skip");
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");

  const projectName = projects.find((p) => p.id === projectId)?.name;
  const where = projectName ? projectName : "your personal variables";

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setError(`${file.name} is larger than ${MAX_BYTES / 1000} KB.`);
      return;
    }
    setText(await file.text());
    setFileName(file.name);
    setError("");
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void loadFile(e.dataTransfer.files[0]);
  };

  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError("");
    try {
      const result = await api.importEnv(text, projectId || null, existing, dryRun);
      if (dryRun) {
        setPreview(result);
        return;
      }
      onClose();
      const skippedNote = result.counts.skipped ? `, kept ${result.counts.skipped} existing` : "";
      toast(`Imported ${plural(result.imported, "variable")} into ${where}${skippedNote}`);
      await onImported();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const willSave = preview ? preview.counts.new + preview.counts.changed : 0;

  const footer = preview ? (
    <>
      <Button variant="primary" size="lg" className="grow" disabled={busy || willSave === 0} onClick={() => run(false)}>
        {willSave === 0 ? "Nothing to import" : `Import ${plural(willSave, "variable")}`}
      </Button>
      <Button size="lg" onClick={() => setPreview(null)} disabled={busy}>Back</Button>
    </>
  ) : (
    <>
      <Button variant="primary" size="lg" className="grow" disabled={busy || !text.trim()} onClick={() => run(true)}>
        {busy ? "Reading…" : "Preview"}
      </Button>
      <Button size="lg" onClick={onClose}>Cancel</Button>
    </>
  );

  return (
    <Dialog
      eyebrow={preview ? "Step 2 of 2 · Preview" : "Step 1 of 2 · Import .env"}
      title={preview ? <>Into <span className="mono">{where}</span></> : "Import variables from a .env file"}
      onClose={onClose}
      width={640}
      footer={footer}
    >
      {!preview ? (
        <form className="form" onSubmit={(e) => e.preventDefault()}>
          <Field
            label="Project"
            htmlFor="import-project"
            hint="Every variable in the file is saved in this project."
          >
            <select id="import-project" className="select input-lg" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Personal (no project)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </Field>

          <Field
            label={fileName ? <>Contents of <span className="mono">{fileName}</span></> : "Paste the file, or drop it here"}
            htmlFor="import-text"
            hint={
              <>
                <span className="mono">KEY=value</span> lines; comments, <span className="mono">export</span> and quoted or multi-line values work.
                dotenvx-encrypted values can’t be read: paste <span className="mono">dotenvx decrypt --stdout</span> output instead.
              </>
            }
          >
            <textarea
              id="import-text"
              className={`input mono import-drop${dragging ? " is-dragging" : ""}`}
              rows={10}
              placeholder={"DATABASE_URL=postgres://…\nJWT_SECRET=…\n# comments are ignored"}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setFileName("");
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            />
          </Field>
          <div className="import-file-row">
            <Button size="sm" onClick={() => fileRef.current?.click()} trailing={<Icon name="upload" size={14} />}>
              Choose file…
            </Button>
            {/* No accept filter: ".env" files usually have no extension, which accept can't match. */}
            <input
              ref={fileRef}
              type="file"
              hidden
              onChange={(e) => {
                void loadFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>

          <Field label="When a key already exists in the project" hint="Overwritten values stay in each variable’s history, so you can restore them.">
            <Seg label="When a key already exists" options={EXISTING_OPTIONS} value={existing} onChange={setExisting} block />
          </Field>
          {error && <div className="field-error" role="alert">{error}</div>}
        </form>
      ) : (
        <div className="form">
          <p className="import-summary">
            {[
              preview.counts.new && plural(preview.counts.new, "new variable"),
              preview.counts.changed && `${preview.counts.changed} to overwrite`,
              preview.counts.unchanged && `${preview.counts.unchanged} already saved`,
              preview.counts.skipped && `${preview.counts.skipped} existing kept`,
              preview.errors.length && plural(preview.errors.length, "line") + " not imported",
            ]
              .filter(Boolean)
              .join(" · ") || "The file has no variables."}
          </p>

          {preview.results.length > 0 && (
            <div className="table-wrap import-table">
              <table className="data-table">
                <thead>
                  <tr><th>Key</th><th>Line</th><th>Result</th></tr>
                </thead>
                <tbody>
                  {preview.results.map((r) => (
                    <tr key={r.key}>
                      <td className="mono">{r.key}</td>
                      <td className="num">{r.line}</td>
                      <td><Tag tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Tag></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {preview.errors.length > 0 && (
            <div className="import-issues" role="alert">
              <div className="field-label"><Icon name="alert" size={14} /> Not imported</div>
              <ul>
                {preview.errors.map((e) => (
                  <li key={`${e.line}-${e.key ?? ""}`}>
                    <span className="mono">line {e.line}{e.key ? ` · ${e.key}` : ""}</span>: {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {preview.warnings.length > 0 && (
            <ul className="import-warnings muted">
              {preview.warnings.map((w) => (
                <li key={`${w.line}-${w.key}`}><span className="mono">line {w.line}</span>: {w.message}</li>
              ))}
            </ul>
          )}
          {preview.counts.skipped > 0 && (
            <p className="muted import-hint">
              To replace the {plural(preview.counts.skipped, "existing value")} too, go back and choose “Overwrite changed values”.
            </p>
          )}
          {error && <div className="field-error" role="alert">{error}</div>}
        </div>
      )}
    </Dialog>
  );
}
