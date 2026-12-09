import { useState } from "react";
import { Trash2, Loader2 } from "lucide-react";

interface Props {
  folderName: string;
  onClose: () => void;
  /** Should throw on failure so the server's message can be shown here */
  onConfirm: () => Promise<void>;
}

export function ConfirmDeleteFolderModal({
  folderName,
  onClose,
  onConfirm,
}: Props) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  const handleConfirm = async () => {
    setDeleting(true);
    setError("");
    try {
      await onConfirm();
      onClose();
    } catch (e: any) {
      setError(e.message || "Could not move the folder to the Recycle Bin.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ backgroundColor: "rgba(0,0,0,0.5)" }}
      onClick={deleting ? undefined : onClose}
    >
      <div
        className="w-full max-w-md rounded-lg shadow-2xl"
        style={{ backgroundColor: "white" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-6">
          <div className="flex items-center gap-3 mb-3">
            <div
              className="size-10 rounded-full flex items-center justify-center"
              style={{ backgroundColor: "var(--compliance-danger)10" }}
            >
              <Trash2
                className="size-5"
                style={{ color: "var(--compliance-danger)" }}
              />
            </div>
            <h3 className="font-medium" style={{ color: "var(--grey-900)" }}>
              Move this folder to the Recycle Bin?
            </h3>
          </div>
          <p className="text-sm mb-2" style={{ color: "var(--grey-700)" }}>
            <strong>{folderName}</strong> will be moved to the Recycle Bin, together with its subfolders and the documents inside them.
          </p>
          <p className="text-sm" style={{ color: "var(--grey-600)" }}>
            Nothing is permanently deleted. RSS staff can restore the folder
            from the Recycle Bin at any time.
          </p>
          {error && (
            <div
              className="mt-4 p-3 rounded-lg text-sm"
              style={{
                backgroundColor: "var(--compliance-danger)10",
                color: "var(--compliance-danger)",
              }}
            >
              {error}
            </div>
          )}
        </div>
        <div
          className="px-6 py-4 border-t flex justify-end gap-3"
          style={{ borderColor: "var(--grey-200)" }}
        >
          <button
            onClick={onClose}
            disabled={deleting}
            className="px-5 py-2 rounded-lg text-sm"
            style={{
              backgroundColor: "var(--grey-100)",
              color: "var(--grey-700)",
            }}
          >
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            disabled={deleting}
            className="px-5 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-60 flex items-center gap-2"
            style={{ backgroundColor: "var(--compliance-danger)" }}
          >
            {deleting && <Loader2 className="size-4 animate-spin" />}
            {deleting ? "Moving…" : "Move to Recycle Bin"}
          </button>
        </div>
      </div>
    </div>
  );
}