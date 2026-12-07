import { useMemo, useState } from "react";
import { X, Loader2 } from "lucide-react";
import type { ApiFolder } from "../../api/documentLibrary";

interface Props {
  folder: ApiFolder;
  folders: ApiFolder[];
  onClose: () => void;
  onSave: (name: string, parentId: number | null) => Promise<void>;
}

export function EditFolderModal({ folder, folders, onClose, onSave }: Props) {
  const [name, setName] = useState(folder.name);
  const [parentId, setParentId] = useState<number | null>(folder.parent_id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Valid destinations: same site only, and never the folder itself
  // or anything inside it (that would create a loop).
  const options = useMemo(() => {
    const sameSite = folders.filter(
      (f) => (f.site_id ?? null) === (folder.site_id ?? null),
    );

    const blocked = new Set<number>([folder.id]);
    let changed = true;
    while (changed) {
      changed = false;
      sameSite.forEach((f) => {
        if (f.parent_id && blocked.has(f.parent_id) && !blocked.has(f.id)) {
          blocked.add(f.id);
          changed = true;
        }
      });
    }

    const result: { id: number; label: string }[] = [];
    const walk = (pid: number | null, depth: number) => {
      sameSite
        .filter((f) => (f.parent_id ?? null) === pid && !blocked.has(f.id))
        .sort((a, b) => a.name.localeCompare(b.name))
        .forEach((f) => {
          result.push({
            id: f.id,
            label: `${"\u00A0\u00A0\u00A0".repeat(depth)}${f.name}`,
          });
          walk(f.id, depth + 1);
        });
    };
    walk(null, 0);
    return result;
  }, [folder.id, folder.site_id, folders]);

  const handleSave = async () => {
    if (!name.trim()) return setError("Folder name is required.");
    if (/[\\/]/.test(name)) {
      return setError("Folder name cannot contain / or \\");
    }
    setSaving(true);
    setError("");
    try {
      await onSave(name.trim(), parentId);
      onClose();
    } catch (e: any) {
      setError(e.message || "Could not save changes.");
    } finally {
      setSaving(false);
    }
  };

  const inputStyle = {
    backgroundColor: "white",
    borderColor: "var(--grey-300)",
    color: "var(--grey-900)",
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ backgroundColor: "rgba(0,0,0,0.5)" }}
      onClick={saving ? undefined : onClose}
    >
      <div
        className="w-full max-w-md rounded-lg shadow-2xl"
        style={{ backgroundColor: "white" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-6 py-4 border-b flex items-center justify-between"
          style={{ borderColor: "var(--grey-200)" }}
        >
          <h3 className="font-medium" style={{ color: "var(--grey-900)" }}>
            Rename / Move Folder
          </h3>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-secondary"
            aria-label="Close"
          >
            <X className="size-5" style={{ color: "var(--grey-500)" }} />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div
              className="p-3 rounded-lg text-sm"
              style={{
                backgroundColor: "var(--compliance-danger)10",
                color: "var(--compliance-danger)",
              }}
            >
              {error}
            </div>
          )}

          <div>
            <label
              className="block text-xs font-medium mb-1"
              style={{ color: "var(--grey-700)" }}
            >
              Folder name
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border text-sm outline-none"
              style={inputStyle}
            />
          </div>

          <div>
            <label
              className="block text-xs font-medium mb-1"
              style={{ color: "var(--grey-700)" }}
            >
              Move to (parent folder)
            </label>
            <select
              value={parentId ?? ""}
              onChange={(e) =>
                setParentId(e.target.value ? Number(e.target.value) : null)
              }
              className="w-full px-3 py-2 rounded-lg border text-sm outline-none"
              style={inputStyle}
            >
              <option value="">Top level (no parent)</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            <p className="text-xs mt-1" style={{ color: "var(--grey-500)" }}>
              Folders can only be moved within the same site.
            </p>
          </div>
        </div>

        <div
          className="px-6 py-4 border-t flex justify-end gap-3"
          style={{ borderColor: "var(--grey-200)" }}
        >
          <button
            onClick={onClose}
            disabled={saving}
            className="px-5 py-2 rounded-lg text-sm"
            style={{
              backgroundColor: "var(--grey-100)",
              color: "var(--grey-700)",
            }}
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-60 flex items-center gap-2"
            style={{ backgroundColor: "var(--brand-blue)" }}
          >
            {saving && <Loader2 className="size-4 animate-spin" />}
            {saving ? "Saving…" : "Save Changes"}
          </button>
        </div>
      </div>
    </div>
  );
}