import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  FolderPlus,
  Upload,
  Download,
  FileText,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  MoreVertical,
  Clock,
  Archive,
  Pencil,
  Trash2,
} from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

import { VersionHistoryDrawer } from "../components/version-history-drawer";
import { ConfirmDeactivationModal } from "../components/confirm-deactivation-modal";
import { CreateFolderModal } from "../components/create-folder-modal";
import { UploadDocumentModal } from "../components/upload-document-modal";
import { EditFolderModal } from "../components/edit-folder-modal";
import { EditDocumentModal } from "../components/edit-document-modal";
import { ConfirmDeleteFolderModal } from "../components/confirm-delete-folder-modal";
import {
  ApiDocument,
  ApiEmployee,
  ApiFolder,
  ApiVersion,
  archiveDocument,
  createFolder,
  deleteFolder,
  downloadFolderZip,
  fetchDocuments,
  fetchEmployees,
  fetchFileUrl,
  fetchFolders,
  fetchVersions,
  updateDocument,
  updateFolder,
  uploadDocument,
  uploadNewVersion,
} from "../../api/documentLibrary";
import { useAuth } from "../contexts/auth-context";
import { getSites } from "../../api/siteAPI";

interface FolderNode extends ApiFolder {
  children: FolderNode[];
}

type UploadModalState =
  | { mode: "new" }
  | { mode: "version"; doc: ApiDocument }
  | null;

const formatDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-ZA", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "—";

const formatSize = (bytes: number | null) => {
  if (!bytes) return "—";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

function buildTree(folders: ApiFolder[]): FolderNode[] {
  const map = new Map<number, FolderNode>();
  folders.forEach((f) => map.set(f.id, { ...f, children: [] }));
  const roots: FolderNode[] = [];
  map.forEach((node) => {
    if (node.parent_id && map.has(node.parent_id)) {
      map.get(node.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  });
  return roots;
}

function getFileKind(doc: ApiDocument): "pdf" | "doc" | "xls" | "other" {
  const ext = doc.file_name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "pdf";
  if (["doc", "docx"].includes(ext)) return "doc";
  if (["xls", "xlsx", "csv"].includes(ext)) return "xls";
  return "other";
}

const STATUS_LABEL = {
  valid: "Valid",
  expiring: "Expiring Soon",
  expired: "Expired",
} as const;

export function DocumentLibrary() {
  const [folders, setFolders] = useState<ApiFolder[]>([]);
  const [employees, setEmployees] = useState<ApiEmployee[]>([]);
  const [documents, setDocuments] = useState<ApiDocument[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<number[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<number | null>(null);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [pageError, setPageError] = useState("");

  const [menu, setMenu] = useState<{
    doc: ApiDocument;
    top: number;
    right: number;
  } | null>(null);

  const [folderModal, setFolderModal] = useState<null | {
    parent: ApiFolder | null;
  }>(null);
  const [uploadModal, setUploadModal] = useState<UploadModalState>(null);
  const [editFolderOpen, setEditFolderOpen] = useState(false);
  const [docToEdit, setDocToEdit] = useState<ApiDocument | null>(null);

  // Drag & drop: which folder is being dragged, and where it is hovering
  // (a folder id, or "root" for the top-level drop zone)
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<number | "root" | null>(null);

  const [deleteFolderOpen, setDeleteFolderOpen] = useState(false);

  const [selectedDocument, setSelectedDocument] = useState<ApiDocument | null>(
    null,
  );
  const [versions, setVersions] = useState<ApiVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [documentToArchive, setDocumentToArchive] =
    useState<ApiDocument | null>(null);

  const tree = useMemo(() => buildTree(folders), [folders]);
  const activeFolder = folders.find((f) => f.id === activeFolderId) ?? null;

  // Breadcrumb: root → … → active folder
  const breadcrumb = useMemo(() => {
    const trail: ApiFolder[] = [];
    let current = activeFolder;
    while (current) {
      trail.unshift(current);
      current = folders.find((f) => f.id === current!.parent_id) ?? null;
    }
    return trail;
  }, [activeFolder, folders]);

  /* ----------------------------- loading ----------------------------- */

  const loadFolders = async () => {
    try {
      const data = await fetchFolders();
      setFolders(data);
      return data;
    } catch (e: any) {
      setPageError(e.message);
      return [];
    }
  };

  useEffect(() => {
    (async () => {
      const data = await loadFolders();
      if (data.length > 0) {
        const roots = data.filter((f) => !f.parent_id);
        if (roots[0]) setActiveFolderId(roots[0].id);
      }
      try {
        const emps = await fetchEmployees();
        setEmployees(emps.filter((e) => e.status !== "Inactive"));
      } catch {
        /* dropdown will just be empty */
      }
    })();
  }, []);

  const loadDocuments = async (folderId: number | null) => {
    if (!folderId) return setDocuments([]);
    setLoadingDocs(true);
    try {
      setDocuments(await fetchDocuments(folderId));
      setPageError("");
    } catch (e: any) {
      setPageError(e.message);
    } finally {
      setLoadingDocs(false);
    }
  };

  useEffect(() => {
    loadDocuments(activeFolderId);
  }, [activeFolderId]);

  /* ----------------------------- folders ----------------------------- */

  const toggleFolder = (id: number) =>
    setExpandedFolders((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  const { user } = useAuth();
  const isClient = user?.role === "client";
  const [siteOptions, setSiteOptions] = useState<
    { id: number; name: string }[]
  >([]);

  const siteNameById = useMemo(
    () => new Map(siteOptions.map((s) => [s.id, s.name])),
    [siteOptions],
  );

  useEffect(() => {
    if (isClient) return;
    getSites()
      .then((data: any[]) =>
        setSiteOptions(data.map((s) => ({ id: Number(s.id), name: s.name }))),
      )
      .catch((err) => {
        console.error("Failed to load sites:", err);
        setPageError("Could not load sites: " + err.message);
      });
  }, [isClient]);

  const handleCreateFolder = async (name: string, siteId?: number | null) => {
    const parent = folderModal?.parent ?? null;
    const created = await createFolder(name, parent?.id ?? null, siteId);
    await loadFolders();
    if (parent) {
      setExpandedFolders((prev) =>
        prev.includes(parent.id) ? prev : [...prev, parent.id],
      );
    }
    setActiveFolderId(created.id);
  };

  const handleDownloadZip = async () => {
    if (!activeFolder) return;
    try {
      await downloadFolderZip(activeFolder);
    } catch (e: any) {
      alert(e.message);
    }
  };

  // Rename and/or move the selected folder. Throws on failure so the
  // modal can show the server's message (duplicate name, loop, etc.).
  const handleSaveFolder = async (name: string, parentId: number | null) => {
    if (!activeFolder) return;
    await updateFolder(activeFolder.id, { name, parentId });
    await loadFolders();
    if (parentId) {
      setExpandedFolders((prev) =>
        prev.includes(parentId) ? prev : [...prev, parentId],
      );
    }
  };

  /* ---------------------------- documents ---------------------------- */

  /* ------------------------- drag & drop move ------------------------- */

  const dragged = folders.find((f) => f.id === draggingId) ?? null;

  // Is `targetId` (null = top level) a valid place to drop the dragged folder?
  const canDropOn = (targetId: number | null) => {
    if (!dragged) return false;
    if ((dragged.parent_id ?? null) === targetId) return false; // already there
    if (targetId === null) return true;
    if (targetId === dragged.id) return false;

    const target = folders.find((f) => f.id === targetId);
    if (!target) return false;
    // Folders can only move within the same site
    if ((target.site_id ?? null) !== (dragged.site_id ?? null)) return false;

    // Never into its own subfolder (walk up from the target)
    let cur: ApiFolder | undefined = target;
    while (cur) {
      if (cur.id === dragged.id) return false;
      const parentId: number | null = cur.parent_id;
      cur = parentId ? folders.find((f) => f.id === parentId) : undefined;
    }
    return true;
  };

  const endDrag = () => {
    setDraggingId(null);
    setDropTarget(null);
  };

  const handleDropOn = async (targetId: number | null) => {
    const folder = dragged;
    const allowed = canDropOn(targetId);
    endDrag();
    if (!folder || !allowed) return;
    try {
      await updateFolder(folder.id, { parentId: targetId });
      await loadFolders();
      if (targetId) {
        setExpandedFolders((prev) =>
          prev.includes(targetId) ? prev : [...prev, targetId],
        );
      }
      setPageError("");
    } catch (e: any) {
      // e.g. a folder with that name already exists in the destination
      setPageError(e.message);
    }
  };

  // Throws on failure so the modal can show the server's reason
  // (e.g. "This folder contains subfolders...").
  const handleDeleteFolder = async () => {
    if (!activeFolder) return;
    const deleted = activeFolder;
    await deleteFolder(deleted.id);

    const data = await loadFolders();
    setExpandedFolders((prev) => prev.filter((id) => id !== deleted.id));

    // Land on the parent if there is one, otherwise the first top-level folder
    const next =
      (deleted.parent_id && data.find((f) => f.id === deleted.parent_id)) ||
      data.find((f) => !f.parent_id) ||
      null;
    setActiveFolderId(next ? next.id : null);
  };

  const handleUploadSubmit = async (formData: FormData) => {
    if (!uploadModal) return;
    if (uploadModal.mode === "new") {
      if (!activeFolderId) throw new Error("Select a folder first");
      formData.append("folderId", String(activeFolderId));
      await uploadDocument(formData);
    } else {
      await uploadNewVersion(uploadModal.doc.id, formData);
    }
    await loadDocuments(activeFolderId);
  };

  const handleSaveDocument = async (data: {
    name: string;
    expiryDate: string | null;
    lastUpdatedDate: string | null;
  }) => {
    if (!docToEdit) return;
    await updateDocument(docToEdit.id, data);
    await loadDocuments(activeFolderId);
  };

  const openFile = async (
    docId: number,
    mode: "view" | "download",
    versionId?: number,
  ) => {
    // Open the tab synchronously so popup blockers don't stop it
    const win = mode === "view" ? window.open("", "_blank") : null;
    try {
      const url = await fetchFileUrl(docId, mode, versionId);
      if (mode === "view" && win) win.location.href = url;
      else window.location.href = url; // attachment header → downloads, page stays
    } catch (e: any) {
      win?.close();
      alert(e.message);
    }
  };

  const openVersionHistory = async (doc: ApiDocument) => {
    setSelectedDocument(doc);
    setLoadingVersions(true);
    try {
      setVersions(await fetchVersions(doc.id));
    } catch (e: any) {
      alert(e.message);
    } finally {
      setLoadingVersions(false);
    }
  };

  const confirmArchive = async () => {
    const doc = documentToArchive; // capture before the modal clears it
    if (!doc) return;
    try {
      await archiveDocument(doc.id);
      await loadDocuments(activeFolderId);
    } catch (e: any) {
      alert(e.message);
    }
  };

  const openMenu = (e: React.MouseEvent, doc: ApiDocument) => {
    e.stopPropagation();
    if (menu?.doc.id === doc.id) return setMenu(null);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const MENU_HEIGHT = 240;
    const top =
      rect.bottom + MENU_HEIGHT > window.innerHeight
        ? rect.top - MENU_HEIGHT - 4
        : rect.bottom + 4;
    setMenu({ doc, top, right: window.innerWidth - rect.right });
  };

  /* ----------------------------- register PDF ----------------------------- */

  const handleDownloadRegister = () => {
    if (!activeFolder) return;
    const pdf = new jsPDF({ orientation: "landscape" });
    const path = breadcrumb.map((f) => f.name).join(" / ");

    pdf.setFontSize(16);
    pdf.text("Document Register", 14, 16);
    pdf.setFontSize(10);
    pdf.text(path, 14, 23);
    pdf.text(
      `Generated: ${formatDate(new Date().toISOString().slice(0, 10))}`,
      14,
      29,
    );

    autoTable(pdf, {
      startY: 35,
      head: [
        [
          "Document Name",
          "Revision",
          "Last Updated",
          "Updated By",
          "Expiry Date",
          "Status",
        ],
      ],
      body: documents.map((d) => [
        d.name,
        `Rev ${d.current_version}`,
        formatDate(d.last_updated_date),
        d.updated_by_name ?? "—",
        formatDate(d.expiry_date),
        STATUS_LABEL[d.status],
      ]),
      headStyles: { fillColor: [30, 64, 175] },
      styles: { fontSize: 9 },
    });

    pdf.save(`${activeFolder.name} - Register.pdf`);
  };

  /* ------------------------------- render ------------------------------- */

  return (
    <div className="h-full flex bg-background">
      {/* Left Column - Folder Navigation */}
      <aside
        className="w-80 border-r flex flex-col"
        style={{ backgroundColor: "white", borderColor: "var(--grey-200)" }}
      >
        <div
          className="px-6 py-4 border-b flex items-center justify-between"
          style={{ borderColor: "var(--grey-200)" }}
        >
          <h2
            className="text-lg font-medium"
            style={{ color: "var(--grey-900)" }}
          >
            Site Repositories
          </h2>
          <button
            onClick={() => setFolderModal({ parent: null })}
            className="px-3 py-1.5 rounded-lg flex items-center gap-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: "var(--brand-blue)" }}
          >
            <FolderPlus className="size-4" />
            Create folder
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {tree.length === 0 ? (
            <p className="text-sm" style={{ color: "var(--grey-500)" }}>
              No folders yet. Click “Create folder” to get started.
            </p>
          ) : (
            tree.map((node) => (
              <FolderTree
                key={node.id}
                node={node}
                expandedFolders={expandedFolders}
                activeFolder={activeFolderId}
                onToggle={toggleFolder}
                onSelect={setActiveFolderId}
                siteNameById={isClient ? undefined : siteNameById}
                draggingId={draggingId}
                dropTarget={dropTarget}
                canDropOn={canDropOn}
                onDragStart={setDraggingId}
                onDragEnd={endDrag}
                onDropTarget={setDropTarget}
                onDropOn={handleDropOn}
              />
            ))
          )}

          {/* Drop zone: move a subfolder back to the top level.
              Always rendered so the layout doesn't shift when a drag starts. */}
          <div
            className="mt-2 min-h-16 rounded-lg border-2 border-dashed flex items-center justify-center text-xs transition-colors"
            style={{
              borderColor:
                draggingId && canDropOn(null)
                  ? dropTarget === "root"
                    ? "var(--brand-blue)"
                    : "var(--grey-300)"
                  : "transparent",
              backgroundColor:
                dropTarget === "root" ? "var(--brand-blue)10" : "transparent",
              color: "var(--grey-500)",
            }}
            onDragOver={(e) => {
              if (canDropOn(null)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (dropTarget !== "root") setDropTarget("root");
              }
            }}
            onDragLeave={() => {
              if (dropTarget === "root") setDropTarget(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              handleDropOn(null);
            }}
          >
            {draggingId && canDropOn(null)
              ? "Drop here to move to top level"
              : ""}
          </div>
        </div>
      </aside>

      {/* Right Column - File View */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div
          className="px-8 py-6 border-b"
          style={{ backgroundColor: "white", borderColor: "var(--grey-200)" }}
        >
          {/* Breadcrumb */}
          <div className="flex items-center gap-2 mb-4 text-sm flex-wrap min-h-5">
            {breadcrumb.length === 0 && (
              <span style={{ color: "var(--grey-500)" }}>
                No folder selected
              </span>
            )}
            {breadcrumb.map((f, i) => (
              <span key={f.id} className="flex items-center gap-2">
                {i > 0 && (
                  <ChevronRight
                    className="size-4"
                    style={{ color: "var(--grey-400)" }}
                  />
                )}
                <span
                  className={i === breadcrumb.length - 1 ? "font-medium" : ""}
                  style={{
                    color:
                      i === breadcrumb.length - 1
                        ? "var(--grey-900)"
                        : "var(--grey-500)",
                  }}
                >
                  {f.name}
                </span>
              </span>
            ))}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={() => setUploadModal({ mode: "new" })}
              disabled={!activeFolder}
              className="px-4 py-2 rounded-lg flex items-center gap-2 font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
              style={{ backgroundColor: "var(--brand-blue)" }}
            >
              <Upload className="size-5" />
              Upload Document
            </button>

            <button
              onClick={() => setFolderModal({ parent: activeFolder })}
              disabled={!activeFolder}
              className="px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors disabled:opacity-40"
              style={{
                backgroundColor: "var(--grey-100)",
                color: "var(--grey-900)",
              }}
            >
              <FolderPlus className="size-5" />
              New Subfolder
            </button>

            <button
              onClick={() => setEditFolderOpen(true)}
              disabled={!activeFolder}
              className="px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors disabled:opacity-40"
              style={{
                backgroundColor: "var(--grey-100)",
                color: "var(--grey-900)",
              }}
            >
              <Pencil className="size-5" />
              Rename / Move Folder
            </button>

            <button
              onClick={() => setDeleteFolderOpen(true)}
              disabled={!activeFolder}
              className="px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors disabled:opacity-40"
              style={{
                backgroundColor: "var(--compliance-danger)10",
                color: "var(--compliance-danger)",
              }}
            >
              <Trash2 className="size-5" />
              Delete Folder
            </button>

            <button
              onClick={handleDownloadZip}
              disabled={!activeFolder}
              className="px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors disabled:opacity-40"
              style={{
                backgroundColor: "var(--grey-100)",
                color: "var(--grey-900)",
              }}
            >
              <Download className="size-5" />
              Download Folder (ZIP)
            </button>

            <button
              onClick={handleDownloadRegister}
              disabled={!activeFolder || documents.length === 0}
              className="px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors disabled:opacity-40"
              style={{
                backgroundColor: "var(--grey-100)",
                color: "var(--grey-900)",
              }}
            >
              <FileText className="size-5" />
              Download Register (PDF)
            </button>
          </div>

          {pageError && (
            <p
              className="text-sm mt-3"
              style={{ color: "var(--compliance-danger)" }}
            >
              {pageError}
            </p>
          )}
        </div>

        {/* Document Table */}
        <div className="flex-1 overflow-auto p-8">
          <div
            className="rounded-lg border overflow-hidden"
            style={{ backgroundColor: "white", borderColor: "var(--grey-200)" }}
          >
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr
                    className="border-b"
                    style={{
                      backgroundColor: "var(--grey-50)",
                      borderColor: "var(--grey-200)",
                    }}
                  >
                    {[
                      "Document Name",
                      "Revision",
                      "Last Updated",
                      "Expiry Date",
                      "Status",
                      "Actions",
                    ].map((h) => (
                      <th
                        key={h}
                        className="px-6 py-4 text-left text-sm font-medium"
                        style={{ color: "var(--grey-700)" }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {documents.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-6 py-12 text-center text-sm"
                        style={{ color: "var(--grey-500)" }}
                      >
                        {!activeFolder
                          ? "Create or select a folder to see its documents."
                          : loadingDocs
                            ? "Loading…"
                            : "No documents in this folder yet."}
                      </td>
                    </tr>
                  )}

                  {documents.map((doc) => (
                    <tr
                      key={doc.id}
                      className="border-b hover:bg-secondary transition-colors cursor-pointer"
                      style={{ borderColor: "var(--grey-200)" }}
                      onClick={() => openVersionHistory(doc)}
                    >
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <FileIcon kind={getFileKind(doc)} />
                          <div>
                            <div
                              className="text-sm font-medium"
                              style={{ color: "var(--grey-900)" }}
                            >
                              {doc.name}
                            </div>
                            <div
                              className="text-xs"
                              style={{ color: "var(--grey-500)" }}
                            >
                              {doc.file_name} • {formatSize(doc.file_size)}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-6 py-4">
                        <span
                          className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium"
                          style={{
                            backgroundColor: "var(--brand-blue)20",
                            color: "var(--brand-blue)",
                          }}
                        >
                          Rev {doc.current_version}
                        </span>
                      </td>

                      <td className="px-6 py-4">
                        <div className="text-sm">
                          <div style={{ color: "var(--grey-900)" }}>
                            {formatDate(doc.last_updated_date)}
                          </div>
                          <div
                            className="text-xs"
                            style={{ color: "var(--grey-500)" }}
                          >
                            by {doc.updated_by_name ?? "—"}
                          </div>
                        </div>
                      </td>

                      <td className="px-6 py-4">
                        <span
                          className="text-sm"
                          style={{ color: "var(--grey-700)" }}
                        >
                          {formatDate(doc.expiry_date)}
                        </span>
                      </td>

                      <td className="px-6 py-4">
                        <StatusBadge status={doc.status} />
                      </td>

                      <td className="px-6 py-4">
                        <button
                          onClick={(e) => openMenu(e, doc)}
                          className="p-2 rounded hover:bg-secondary transition-colors"
                          aria-label="More actions"
                        >
                          <MoreVertical
                            className="size-4"
                            style={{ color: "var(--grey-600)" }}
                          />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Action menu (fixed so the table's overflow never clips it) */}
      {menu && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setMenu(null)} />
          <div
            className="fixed w-56 rounded-lg border shadow-lg overflow-hidden z-20"
            style={{
              top: menu.top,
              right: menu.right,
              backgroundColor: "white",
              borderColor: "var(--grey-200)",
            }}
          >
            <MenuItem
              icon={<Pencil className="size-4" />}
              label="Edit Details"
              onClick={() => {
                setDocToEdit(menu.doc);
                setMenu(null);
              }}
            />
            <MenuItem
              icon={<Download className="size-4" />}
              label="Download"
              onClick={() => {
                openFile(menu.doc.id, "download");
                setMenu(null);
              }}
            />
            <MenuItem
              icon={<Upload className="size-4" />}
              label="Upload New Version"
              onClick={() => {
                setUploadModal({ mode: "version", doc: menu.doc });
                setMenu(null);
              }}
            />
            <MenuItem
              icon={<Clock className="size-4" />}
              label="View Version History"
              onClick={() => {
                openVersionHistory(menu.doc);
                setMenu(null);
              }}
            />
            <div
              className="border-t"
              style={{ borderColor: "var(--grey-200)" }}
            />
            <MenuItem
              icon={<Archive className="size-4" />}
              label="Move to Archive"
              danger
              onClick={() => {
                setDocumentToArchive(menu.doc);
                setShowArchiveModal(true);
                setMenu(null);
              }}
            />
          </div>
        </>
      )}

      {/* Modals */}
      {folderModal && (
        <CreateFolderModal
          parentName={folderModal.parent?.name}
          sites={!isClient && !folderModal.parent ? siteOptions : undefined}
          onClose={() => setFolderModal(null)}
          onCreate={handleCreateFolder}
        />
      )}

      {editFolderOpen && activeFolder && (
        <EditFolderModal
          folder={activeFolder}
          folders={folders}
          onClose={() => setEditFolderOpen(false)}
          onSave={handleSaveFolder}
        />
      )}

      {deleteFolderOpen && activeFolder && (
        <ConfirmDeleteFolderModal
          folderName={activeFolder.name}
          onClose={() => setDeleteFolderOpen(false)}
          onConfirm={handleDeleteFolder}
        />
      )}

      {docToEdit && (
        <EditDocumentModal
          doc={docToEdit}
          onClose={() => setDocToEdit(null)}
          onSave={handleSaveDocument}
        />
      )}

      {uploadModal && (
        <UploadDocumentModal
          mode={uploadModal.mode}
          documentName={
            uploadModal.mode === "version" ? uploadModal.doc.name : undefined
          }
          defaultExpiry={
            uploadModal.mode === "version" ? uploadModal.doc.expiry_date : null
          }
          employees={employees}
          onClose={() => setUploadModal(null)}
          onSubmit={handleUploadSubmit}
        />
      )}

      {selectedDocument && (
        <VersionHistoryDrawer
          isOpen
          onClose={() => {
            setSelectedDocument(null);
            setVersions([]);
          }}
          documentName={selectedDocument.name}
          currentRevision={String(selectedDocument.current_version)}
          loading={loadingVersions}
          versions={versions.map((v) => ({
            id: v.id,
            revision: String(v.version_number),
            date: v.created_at,
            user: v.updated_by_name ?? "—",
            fileSize: formatSize(v.file_size),
            fileName: v.file_name,
            changes: v.change_summary ?? "",
          }))}
          fetchUrl={(versionId, mode) =>
            fetchFileUrl(selectedDocument.id, mode, versionId)
          }
        />
      )}

      <ConfirmDeactivationModal
        isOpen={showArchiveModal}
        onClose={() => {
          setShowArchiveModal(false);
          setDocumentToArchive(null);
        }}
        onConfirm={confirmArchive}
        itemName={documentToArchive?.name}
      />
    </div>
  );
}

/* ------------------------------ sub-components ------------------------------ */

function MenuItem({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full px-4 py-2 text-left flex items-center gap-2 text-sm hover:bg-secondary transition-colors"
      style={{ color: danger ? "var(--compliance-danger)" : "var(--grey-700)" }}
    >
      {icon}
      {label}
    </button>
  );
}

interface FolderTreeProps {
  node: FolderNode;
  expandedFolders: number[];
  activeFolder: number | null;
  onToggle: (id: number) => void;
  onSelect: (id: number) => void;
  level?: number;
  siteNameById?: Map<number, string>;
  // drag & drop
  draggingId?: number | null;
  dropTarget?: number | "root" | null;
  canDropOn?: (targetId: number | null) => boolean;
  onDragStart?: (id: number) => void;
  onDragEnd?: () => void;
  onDropTarget?: (target: number | "root" | null) => void;
  onDropOn?: (targetId: number | null) => void;
}

function FolderTree({
  node,
  expandedFolders,
  activeFolder,
  onToggle,
  onSelect,
  level = 0,
  siteNameById,
  draggingId,
  dropTarget,
  canDropOn,
  onDragStart,
  onDragEnd,
  onDropTarget,
  onDropOn,
}: FolderTreeProps) {
  const isExpanded = expandedFolders.includes(node.id);
  const isActive = activeFolder === node.id;
  const isDropTarget = dropTarget === node.id;
  const isDragging = draggingId === node.id;
  const hasChildren = node.children.length > 0;

  const handleClick = () => {
    if (hasChildren) onToggle(node.id);
    onSelect(node.id);
  };

  return (
    <div>
      <button
        onClick={handleClick}
        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg transition-colors text-sm"
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", String(node.id));
          onDragStart?.(node.id);
        }}
        onDragEnd={() => onDragEnd?.()}
        onDragOver={(e) => {
          if (canDropOn?.(node.id)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (!isDropTarget) onDropTarget?.(node.id);
          }
        }}
        onDragLeave={() => {
          if (isDropTarget) onDropTarget?.(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onDropOn?.(node.id);
        }}
        style={{
          paddingLeft: `${level * 0.75 + 0.75}rem`,
          backgroundColor: isDropTarget
            ? "var(--brand-blue)25"
            : isActive
              ? "var(--brand-blue)10"
              : "transparent",
          color: isActive ? "var(--brand-blue)" : "var(--grey-700)",
          outline: isDropTarget ? "2px solid var(--brand-blue)" : "none",
          opacity: isDragging ? 0.5 : 1,
          cursor: "grab",
        }}
        onMouseEnter={(e) => {
          if (!isActive)
            e.currentTarget.style.backgroundColor = "var(--grey-100)";
        }}
        onMouseLeave={(e) => {
          if (!isActive) e.currentTarget.style.backgroundColor = "transparent";
        }}
      >
        {hasChildren ? (
          <span className="flex-shrink-0">
            {isExpanded ? (
              <ChevronDown
                className="size-4"
                style={{
                  color: isActive ? "var(--brand-blue)" : "var(--grey-400)",
                }}
              />
            ) : (
              <ChevronRight
                className="size-4"
                style={{
                  color: isActive ? "var(--brand-blue)" : "var(--grey-400)",
                }}
              />
            )}
          </span>
        ) : (
          <span className="w-4" />
        )}
        <span className="flex-shrink-0">
          {isExpanded && hasChildren ? (
            <FolderOpen
              className="size-4"
              style={{
                color: isActive ? "var(--brand-blue)" : "var(--grey-500)",
              }}
            />
          ) : (
            <Folder
              className="size-4"
              style={{
                color: isActive ? "var(--brand-blue)" : "var(--grey-500)",
              }}
            />
          )}
        </span>
        <span className="flex-1 text-left truncate">{node.name}</span>

        {siteNameById && level === 0 && (
          <span
            className="flex-shrink-0 px-2 py-0.5 rounded-full text-xs"
            style={{
              backgroundColor: node.site_id
                ? "var(--brand-blue)15"
                : "var(--grey-100)",
              color: node.site_id ? "var(--brand-blue)" : "var(--grey-600)",
            }}
          >
            {node.site_id ? (siteNameById.get(node.site_id) ?? "Site") : "Main"}
          </span>
        )}
      </button>

      {hasChildren && isExpanded && (
        <div className="mt-1">
          {node.children.map((child) => (
            <FolderTree
              key={child.id}
              node={child}
              expandedFolders={expandedFolders}
              activeFolder={activeFolder}
              onToggle={onToggle}
              onSelect={onSelect}
              level={level + 1}
              siteNameById={siteNameById}
              draggingId={draggingId}
              dropTarget={dropTarget}
              canDropOn={canDropOn}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDropTarget={onDropTarget}
              onDropOn={onDropOn}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function FileIcon({ kind }: { kind: "pdf" | "doc" | "xls" | "other" }) {
  const config = {
    pdf: {
      color: "var(--compliance-danger)",
      bgColor: "var(--compliance-danger)10",
    },
    doc: { color: "var(--brand-blue)", bgColor: "var(--brand-blue)10" },
    xls: {
      color: "var(--compliance-success)",
      bgColor: "var(--compliance-success)10",
    },
    other: { color: "var(--grey-600)", bgColor: "var(--grey-100)" },
  }[kind];

  return (
    <div
      className="size-8 rounded flex items-center justify-center flex-shrink-0"
      style={{ backgroundColor: config.bgColor }}
    >
      <FileText className="size-4" style={{ color: config.color }} />
    </div>
  );
}

function StatusBadge({ status }: { status: "valid" | "expiring" | "expired" }) {
  const config = {
    valid: {
      label: "Valid",
      color: "var(--compliance-success)",
      icon: <CheckCircle2 className="size-4" />,
    },
    expiring: {
      label: "Expiring Soon",
      color: "var(--compliance-warning)",
      icon: <AlertTriangle className="size-4" />,
    },
    expired: {
      label: "Expired",
      color: "var(--compliance-danger)",
      icon: <XCircle className="size-4" />,
    },
  }[status];

  return (
    <div
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-white"
      style={{ backgroundColor: config.color }}
    >
      {config.icon}
      {config.label}
    </div>
  );
}