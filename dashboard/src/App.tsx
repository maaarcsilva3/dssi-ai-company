import {
  useEffect,
  useId,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import {
  type AuthStatus,
  type Deliverable,
  type Employee,
  type ObjectiveImage,
  type RoleId,
  fetchAuthStatus,
  fetchDeliverables,
  fetchRoster,
  postObjective,
  updateRoleBrief,
} from "./api";

const ACCEPTED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

type PendingImage = ObjectiveImage & { id: string; previewUrl: string };

function mimeOf(file: File): ObjectiveImage["mimeType"] | null {
  if (!ACCEPTED_MIME.has(file.type)) return null;
  return file.type as ObjectiveImage["mimeType"];
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error(`Failed to read ${file.name}`));
        return;
      }
      const marker = ";base64,";
      const at = result.indexOf(marker);
      resolve(at === -1 ? result : result.slice(at + marker.length));
    };
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [objective, setObjective] = useState("");
  const [images, setImages] = useState<PendingImage[]>([]);
  const [roster, setRoster] = useState<Employee[]>([]);
  const [deliverables, setDeliverables] = useState<Deliverable[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<RoleId | null>(null);
  const [draftFn, setDraftFn] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputId = useId();

  async function refresh() {
    const [employees, arts] = await Promise.all([
      fetchRoster(),
      fetchDeliverables(),
    ]);
    setRoster(employees);
    setDeliverables([...arts].reverse());
  }

  async function checkAuth() {
    setAuthError(null);
    try {
      const next = await fetchAuthStatus();
      setAuth(next);
      if (next.signedIn) {
        await refresh();
      }
    } catch (err) {
      setAuth(null);
      setAuthError(
        err instanceof Error
          ? `${err.message} — start HQ with: cd ai-company && npm run serve`
          : "Failed to reach HQ",
      );
    }
  }

  useEffect(() => {
    checkAuth().catch(() => undefined);
  }, []);

  async function addImageFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (list.length === 0) return;

    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      setStatus(`At most ${MAX_IMAGES} images per objective.`);
      return;
    }

    const next: PendingImage[] = [];
    const errors: string[] = [];
    for (const file of list.slice(0, room)) {
      const mime = mimeOf(file);
      if (!mime) {
        errors.push(`${file.name}: use JPEG, PNG, WebP, or GIF.`);
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        errors.push(`${file.name}: max ${MAX_IMAGE_BYTES / (1024 * 1024)} MB.`);
        continue;
      }
      try {
        const data = await readFileAsBase64(file);
        next.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          data,
          mimeType: mime,
          previewUrl: URL.createObjectURL(file),
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed to read ${file.name}`);
      }
    }

    if (next.length > 0) {
      setImages((cur) => [...cur, ...next]);
    }
    if (errors.length > 0) {
      setStatus(errors.join(" "));
    } else if (list.length > room) {
      setStatus(`Only ${room} more image(s) fit (max ${MAX_IMAGES}).`);
    }
  }

  function removeImage(id: string) {
    setImages((cur) => {
      const target = cur.find((img) => img.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return cur.filter((img) => img.id !== id);
    });
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length === 0) return;
    e.preventDefault();
    void addImageFiles(files);
  }

  function onDrop(e: DragEvent<HTMLFormElement>) {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer?.files?.length) {
      void addImageFiles(e.dataTransfer.files);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!objective.trim() && images.length === 0) return;
    setBusy(true);
    setStatus(
      images.length > 0
        ? `Objective + ${images.length} image(s) sent to HQ…`
        : "Objective sent to HQ…",
    );
    try {
      const payload = images.map(({ data, mimeType }) => ({ data, mimeType }));
      const res = await postObjective(objective.trim(), payload);
      const parts = [
        res.continuationToken
          ? `Accepted (${res.continuationToken})`
          : "Accepted",
        res.imageCount ? `${res.imageCount} image(s)` : null,
        "Refresh deliverables in a moment. Open playground to watch the run.",
      ].filter(Boolean);
      setStatus(parts.join(". "));
      setObjective("");
      setImages((cur) => {
        for (const img of cur) URL.revokeObjectURL(img.previewUrl);
        return [];
      });
      window.setTimeout(() => {
        refresh().catch(() => undefined);
      }, 4000);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Failed to post objective");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(emp: Employee) {
    setEditing(emp.role);
    setDraftFn(emp.function);
  }

  async function saveEdit(role: RoleId) {
    setBusy(true);
    try {
      await updateRoleBrief(role, draftFn.trim());
      setEditing(null);
      await refresh();
      setStatus(`Updated ${role} brief.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Failed to update brief");
    } finally {
      setBusy(false);
    }
  }

  if (!auth?.signedIn) {
    return (
      <div className="page">
        <div className="atmosphere" aria-hidden="true" />
        <header className="hero">
          <p className="eyebrow">CEO console</p>
          <h1 className="brand">AI Company</h1>
          <p className="lede">
            Sign in to Cursor before using the playground or assigning work to
            employees.
          </p>
          <div className="login-gate">
            <p className="login-title">Login required</p>
            <ol className="login-steps">
              <li>
                In the parent folder: <code>npm run login</code> (if needed)
              </li>
              <li>
                Then <code>npm run serve</code> — starts HQ + this console
              </li>
              <li>
                Playground: <code>http://127.0.0.1:3000/playground</code>
              </li>
            </ol>
            <div className="cta-row">
              <button type="button" onClick={() => checkAuth()}>
                I signed in — check again
              </button>
            </div>
            {authError ? (
              <p className="status" role="status">
                {authError}
              </p>
            ) : null}
            {auth && !auth.signedIn ? (
              <p className="status" role="status">
                HQ is up, but no Cursor credential was found. Finish{" "}
                <code>npm run login</code> / <code>npm run serve</code> first.
              </p>
            ) : null}
          </div>
        </header>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="atmosphere" aria-hidden="true" />

      <header className="hero">
        <p className="eyebrow">CEO console · signed in via {auth.source}</p>
        <h1 className="brand">AI Company</h1>
        <p className="lede">
          Set the objective. Your AI staff — product, eng, QA, design, marketing,
          finance — runs the work.
        </p>

        <form
          className={`objective-form${dragOver ? " is-dragover" : ""}`}
          onSubmit={onSubmit}
          onDragEnter={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            setDragOver(false);
          }}
          onDrop={onDrop}
        >
          <label htmlFor="objective" className="sr-only">
            Company objective
          </label>
          <textarea
            id="objective"
            name="objective"
            rows={4}
            placeholder="Ship a landing page… Paste or drop screenshots here (JPEG/PNG/WebP/GIF)."
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            onPaste={onPaste}
            disabled={busy}
          />
          {images.length > 0 ? (
            <ul className="image-previews" aria-label="Attached images">
              {images.map((img) => (
                <li key={img.id} className="image-preview">
                  <img src={img.previewUrl} alt="" />
                  <button
                    type="button"
                    className="image-remove"
                    onClick={() => removeImage(img.id)}
                    disabled={busy}
                    aria-label="Remove image"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="attach-hint">
              Paste an image into the box, drop files here, or{" "}
              <label htmlFor={fileInputId} className="attach-link">
                choose files
              </label>
              .
            </p>
          )}
          <input
            id={fileInputId}
            className="sr-only"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            disabled={busy || images.length >= MAX_IMAGES}
            onChange={(e) => {
              if (e.target.files) void addImageFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <div className="cta-row">
            <button
              type="submit"
              disabled={busy || (!objective.trim() && images.length === 0)}
            >
              {busy ? "Sending…" : "Set objective"}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => refresh().catch(() => undefined)}
              disabled={busy}
            >
              Refresh status
            </button>
          </div>
        </form>

        {status ? <p className="status" role="status">{status}</p> : null}
      </header>

      <section className="section" aria-labelledby="roster-heading">
        <h2 id="roster-heading">Roster</h2>
        <p className="section-lede">
          Assign each employee their function. Briefs persist in HQ storage.
        </p>
        <ul className="roster">
          {roster.map((emp) => (
            <li key={emp.role} className="roster-row">
              <div className="roster-meta">
                <span className="role-title">{emp.title}</span>
                <span className="role-id">{emp.role}</span>
              </div>
              {editing === emp.role ? (
                <div className="edit-block">
                  <textarea
                    rows={3}
                    value={draftFn}
                    onChange={(e) => setDraftFn(e.target.value)}
                  />
                  <div className="cta-row">
                    <button
                      type="button"
                      onClick={() => saveEdit(emp.role)}
                      disabled={busy || !draftFn.trim()}
                    >
                      Save brief
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => setEditing(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="role-fn">{emp.function}</p>
                  <button
                    type="button"
                    className="linkish"
                    onClick={() => startEdit(emp)}
                  >
                    Edit function
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="section" aria-labelledby="del-heading">
        <h2 id="del-heading">Deliverables</h2>
        <p className="section-lede">
          Artifacts logged by the COO and specialists after each run.
        </p>
        {deliverables.length === 0 ? (
          <p className="empty">No deliverables yet. Set an objective above.</p>
        ) : (
          <ul className="deliverables">
            {deliverables.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  className="del-toggle"
                  onClick={() =>
                    setExpanded((cur) => (cur === d.id ? null : d.id))
                  }
                  aria-expanded={expanded === d.id}
                >
                  <span className="del-title">{d.title}</span>
                  <span className="del-meta">
                    {d.role} · {d.kind}
                    {d.machine ? ` · ${d.machine}` : ""} ·{" "}
                    {new Date(d.createdAt).toLocaleString()}
                  </span>
                </button>
                {expanded === d.id ? (
                  <pre className="del-body">{d.body}</pre>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="foot">
        HQ agent playground:{" "}
        <code>http://127.0.0.1:3000/playground</code>
      </footer>
    </div>
  );
}
