import { useState } from "react";
import { X, Loader2 } from "lucide-react";
import { SIZE_TYPES } from "./ppe-sizes";
import type { PPECatalogueItem } from "./issue-ppe-modal";

export interface EditablePPE {
  id: number;
  employeeName: string;
  ppeItemId: number | null;
  ppeItemName: string;
  ppeSize: string | null;
  condition: "new" | "re-issued-good";
  issueDate: string;
}

interface Props {
  transaction: EditablePPE;
  catalogueItems: PPECatalogueItem[];
  onClose: () => void;
  onSubmit: (
    id: number,
    data: {
      itemId: number;
      condition: string;
      size?: string;
      issueDate: string;
    },
  ) => Promise<void>;
}

export function EditPPEModal({
  transaction,
  catalogueItems,
  onClose,
  onSubmit,
}: Props) {
  const originalItem =
    catalogueItems.find((i) => i.id === transaction.ppeItemId) ??
    catalogueItems.find((i) => i.name === transaction.ppeItemName);

  const [itemId, setItemId] = useState<number | "">(originalItem?.id ?? "");
  const [condition, setCondition] = useState(transaction.condition);
  const [size, setSize] = useState(transaction.ppeSize ?? "");
  const [issueDate, setIssueDate] = useState(
    transaction.issueDate.slice(0, 10),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const item = catalogueItems.find((i) => i.id === itemId);
  const sizes = item ? SIZE_TYPES[item.sizeType] : [];

  // The record's own item/size is already "taken" from stock, so never lock it.
  const stockFor = (s: string) =>
    item?.sizeStock.find((x) => x.size === s)?.quantity ?? 0;
  const isOriginal = (s: string) =>
    item?.id === originalItem?.id && s === transaction.ppeSize;

  const handleSave = async () => {
    if (!item) return setError("Select a PPE item.");
    if (item.sizeType !== "none" && !size) return setError("Select a size.");
    if (!issueDate) return setError("Issue date is required.");
    setSaving(true);
    setError("");
    try {
      await onSubmit(transaction.id, {
        itemId: item.id,
        condition,
        size: item.sizeType !== "none" ? size : undefined,
        issueDate,
      });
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
          <div>
            <h3 className="font-medium" style={{ color: "var(--grey-900)" }}>
              Edit Issued PPE
            </h3>
            <p className="text-xs" style={{ color: "var(--grey-500)" }}>
              Issued to {transaction.employeeName}
            </p>
          </div>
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
              PPE Item
            </label>
            <select
              value={itemId}
              onChange={(e) => {
                setItemId(e.target.value ? Number(e.target.value) : "");
                setSize("");
              }}
              className={inputClass}
              style={inputStyle}
            >
              <option value="">Select PPE…</option>
              {catalogueItems.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>

          {item && item.sizeType !== "none" && (
            <div>
              <label
                className="block text-xs font-medium mb-1"
                style={labelStyle}
              >
                Size
              </label>
              <select
                value={size}
                onChange={(e) => setSize(e.target.value)}
                className={inputClass}
                style={inputStyle}
              >
                <option value="">Select size…</option>
                {sizes.map((s) => {
                  const qty = stockFor(s);
                  return (
                    <option
                      key={s}
                      value={s}
                      disabled={qty === 0 && !isOriginal(s)}
                    >
                      {s}{" "}
                      {isOriginal(s)
                        ? "(current)"
                        : qty === 0
                          ? "(out of stock)"
                          : `(${qty} left)`}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium mb-1" style={labelStyle}>
              Condition
            </label>
            <select
              value={condition}
              onChange={(e) => setCondition(e.target.value as any)}
              className={inputClass}
              style={inputStyle}
            >
              <option value="new">New</option>
              <option value="re-issued-good">Re-issued (Good)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1" style={labelStyle}>
              Issue date
            </label>
            <input
              type="date"
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
              className={inputClass}
              style={inputStyle}
            />
            <p className="text-xs mt-1" style={{ color: "var(--grey-500)" }}>
              The replacement due date is recalculated from this date.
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