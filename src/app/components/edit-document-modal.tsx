import { useState } from "react";
import { X, Loader2 } from "lucide-react";
import type { ApiDocument } from "../../api/documentLibrary";

interface Props {
  doc: ApiDocument;
  onClose: () => void;
  onSave: (data: {
    name: string;
    expiryDate: string | null;
    lastUpdatedDate: string | null;
  }) => Promise<void>;
}

const toInput = (v: string | null) => (v ? v.slice(0, 10) : "");

export function EditDocumentModal({ doc, onClose, onSave }: Props) {
  const [name, setName] = useState(doc.name);
  const [expiry, setExpiry] = useState(toInput(doc.expiry_date));
  const [updated, setUpdated] = useState(toInput(doc.last_updated_date));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSave = async () => {
    if (!name.trim()) return setError("Document name is required.");
    if (!updated) return setError("Last updated date is required.");
    setSaving(true);
    setError("");
    try {
      await onSave({
        name: name.trim(),
        expiryDate: expiry || null,
        lastUpdatedDate: updated,
      });
      onClose();
    } catch (e: any) {
      setError(e.message || "Could not save changes.");
    } finally {
      setSaving(false);
    }
  };

  const inputClass = "w-full px-3 py-2 rounded-lg border text-sm outline-none";
  const inputStyle = {
    backgroundColor: "white",
    borderColor: "var(--grey-300)",
    color: "var(--grey-900)",
  };
  const labelStyle = { color: "var(--grey-700)" };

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
            Edit Document Details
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
            <label className="block text-xs font-medium mb-1" style={labelStyle}>
              Document name
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputClass}
              style={inputStyle}
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1" style={labelStyle}>
              Last updated date
            </label>
            <input
              type="date"
              value={updated}
              onChange={(e) => setUpdated(e.target.value)}
              className={inputClass}
              style={inputStyle}
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1" style={labelStyle}>
              Expiry date (leave empty for none)
            </label>
            <input
              type="date"
              value={expiry}
              onChange={(e) => setExpiry(e.target.value)}
              className={inputClass}
              style={inputStyle}
            />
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