import { useEffect, useState } from "react";
import { X, Loader2 } from "lucide-react";

// Must match the field name your Add modal sends / uploadTrainingCertificate expects.
const FILE_FIELD = "certificate";

export interface EditableTrainingRecord {
  id: number;
  employeeName: string;
  certificateName: string;
  provider: string;
  trainingType: "internal" | "external" | null;
  trainingCategory: string;
  isLegallyRequired: boolean;
  completionDate: string;
  expiryDate: string;
  fileName: string | null;
}

// Local-date formatting; slicing the ISO string can land on the previous day (UTC+2).
const toInputDate = (v: string | null) => {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const inputClass = "w-full px-4 py-2.5 rounded-lg border text-sm outline-none";
const inputStyle = {
  backgroundColor: "white",
  borderColor: "var(--grey-300)",
  color: "var(--grey-900)",
};
const labelClass = "block text-xs font-medium mb-1.5";

export function EditTrainingRecordModal({
  record,
  onClose,
  onSubmit,
}: {
  record: EditableTrainingRecord | null;
  onClose: () => void;
  onSubmit: (formData: FormData) => Promise<void>;
}) {
  const [form, setForm] = useState({
    certificateName: "",
    provider: "",
    trainingType: "",
    trainingCategory: "Safety",
    isLegallyRequired: false,
    completionDate: "",
    expiryDate: "",
  });
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!record) return;
    setForm({
      certificateName: record.certificateName,
      provider: record.provider,
      trainingType: record.trainingType ?? "",
      trainingCategory: record.trainingCategory || "Safety",
      isLegallyRequired: record.isLegallyRequired,
      completionDate: toInputDate(record.completionDate),
      expiryDate: toInputDate(record.expiryDate),
    });
    setFile(null);
    setError(null);
  }, [record]);

  if (!record) return null;

  const save = async () => {
    if (
      !form.certificateName ||
      !form.provider ||
      !form.completionDate ||
      !form.expiryDate
    ) {
      setError("Please fill in all required fields.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("certificateName", form.certificateName);
      fd.append("provider", form.provider);
      fd.append("trainingType", form.trainingType);
      fd.append("trainingCategory", form.trainingCategory);
      fd.append("isLegallyRequired", String(form.isLegallyRequired));
      fd.append("completionDate", form.completionDate);
      fd.append("expiryDate", form.expiryDate);
      if (file) fd.append(FILE_FIELD, file);
      await onSubmit(fd);
    } catch (e: any) {
      setError(e.message || "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 bg-black bg-opacity-50 z-40"
        onClick={() => !saving && onClose()}
      />
      <div className="fixed inset-0 flex items-center justify-center z-50 p-8">
        <div
          className="w-full max-w-xl rounded-lg shadow-2xl flex flex-col max-h-[90vh]"
          style={{ backgroundColor: "white" }}
        >
          <div
            className="px-6 py-4 border-b flex items-center justify-between"
            style={{ borderColor: "var(--grey-200)" }}
          >
            <div>
              <h3 className="font-medium" style={{ color: "var(--grey-900)" }}>
                Edit Training Record
              </h3>
              <p className="text-xs" style={{ color: "var(--grey-600)" }}>
                {record.employeeName}
              </p>
            </div>
            <button onClick={onClose} className="p-2 rounded-lg">
              <X className="size-5" style={{ color: "var(--grey-500)" }} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-4">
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
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label
                  className={labelClass}
                  style={{ color: "var(--grey-700)" }}
                >
                  Certificate Name *
                </label>
                <input
                  className={inputClass}
                  style={inputStyle}
                  value={form.certificateName}
                  onChange={(e) =>
                    setForm({ ...form, certificateName: e.target.value })
                  }
                />
              </div>
              <div>
                <label
                  className={labelClass}
                  style={{ color: "var(--grey-700)" }}
                >
                  Training Provider *
                </label>
                <input
                  className={inputClass}
                  style={inputStyle}
                  value={form.provider}
                  onChange={(e) =>
                    setForm({ ...form, provider: e.target.value })
                  }
                />
              </div>
              <div>
                <label
                  className={labelClass}
                  style={{ color: "var(--grey-700)" }}
                >
                  Training Type
                </label>
                <select
                  className={inputClass}
                  style={inputStyle}
                  value={form.trainingType}
                  onChange={(e) =>
                    setForm({ ...form, trainingType: e.target.value })
                  }
                >
                  <option value="">Not specified</option>
                  <option value="internal">Internal</option>
                  <option value="external">External</option>
                </select>
              </div>
              <div>
                <label
                  className={labelClass}
                  style={{ color: "var(--grey-700)" }}
                >
                  Category
                </label>
                <input
                  className={inputClass}
                  style={inputStyle}
                  value={form.trainingCategory}
                  onChange={(e) =>
                    setForm({ ...form, trainingCategory: e.target.value })
                  }
                />
              </div>
              <div>
                <label
                  className={labelClass}
                  style={{ color: "var(--grey-700)" }}
                >
                  Completion Date *
                </label>
                <input
                  type="date"
                  className={inputClass}
                  style={inputStyle}
                  value={form.completionDate}
                  onChange={(e) =>
                    setForm({ ...form, completionDate: e.target.value })
                  }
                />
              </div>
              <div>
                <label
                  className={labelClass}
                  style={{ color: "var(--grey-700)" }}
                >
                  Expiry Date *
                </label>
                <input
                  type="date"
                  className={inputClass}
                  style={inputStyle}
                  value={form.expiryDate}
                  onChange={(e) =>
                    setForm({ ...form, expiryDate: e.target.value })
                  }
                />
              </div>
            </div>

            <label
              className="flex items-center gap-2 text-sm"
              style={{ color: "var(--grey-700)" }}
            >
              <input
                type="checkbox"
                checked={form.isLegallyRequired}
                onChange={(e) =>
                  setForm({ ...form, isLegallyRequired: e.target.checked })
                }
              />
              Legally required training
            </label>

            <div>
              <label
                className={labelClass}
                style={{ color: "var(--grey-700)" }}
              >
                Replace Certificate{" "}
                {record.fileName ? `(current: ${record.fileName})` : ""}
              </label>
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.webp"
                className={inputClass}
                style={inputStyle}
                onChange={(e) => setFile(e.target.files?.[0] || null)}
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
              onClick={save}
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
    </>
  );
}
