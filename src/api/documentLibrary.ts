import { authFetch } from "../app/utils/auth-fetch";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:3000";
const BASE = `${API_BASE}/document-library`;

export interface ApiFolder {
  id: number;
  name: string;
  parent_id: number | null;
  /** Which client site owns the folder (RSS-owned folders have none) */
  site_id?: number | null;
}

export interface ApiDocument {
  id: number;
  folder_id: number;
  name: string;
  current_version: number;
  updated_by_name: string | null;
  last_updated_date: string; // YYYY-MM-DD
  expiry_date: string | null;
  status: "valid" | "expiring" | "expired";
  file_name: string;
  file_size: number | null;
  file_mime_type: string | null;
}

export interface ApiArchivedDocument {
  id: number;
  folder_id: number;
  name: string;
  current_version: number;
  updated_by_name: string | null;
  expiry_date: string | null;
  archived_at: string;
  folder_path: string | null;
  file_name: string;
  file_size: number | null;
  file_mime_type: string | null;
}

export interface ApiVersion {
  id: number;
  version_number: number;
  file_name: string;
  file_size: number | null;
  updated_by_name: string | null;
  updated_date: string | null;
  change_summary: string | null;
  created_at: string;
}

export interface ApiEmployee {
  id: number;
  full_name: string;
  status?: string;
}

// Every call carries the login token so the server knows which site you are.
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await authFetch(url, init);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(
      body.message || body.error || `Request failed (${res.status})`,
    );
  }
  return res.json();
}

export const fetchFolders = () => request<ApiFolder[]>(`${BASE}/folders`);

// siteId is only used by RSS staff creating a TOP-LEVEL folder for a client.
// For clients the server stamps their own site and ignores it.
export const createFolder = (
  name: string,
  parentId: number | null,
  siteId?: number | null,
) =>
  request<ApiFolder>(`${BASE}/folders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      parentId,
      // undefined = omitted (server decides), null = main system
      ...(siteId !== undefined ? { siteId } : {}),
      ...(siteId === null ? { mainSystem: true } : {}),
    }),
  });

// Rename a folder and/or move it under another folder (parentId null = top level).
export const updateFolder = (
  folderId: number,
  data: { name?: string; parentId?: number | null },
) =>
  request<ApiFolder>(`${BASE}/folders/${folderId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

// Moves the folder (with its subfolders and documents) to the Recycle Bin.
export const deleteFolder = (folderId: number) =>
  request<{ id: number }>(`${BASE}/folders/${folderId}`, {
    method: "DELETE",
  });

export interface ApiDeletedFolder {
  id: number;
  name: string;
  site_id: number | null;
  deleted_at: string;
  /** Where the folder used to live (null = it was a top-level folder) */
  parent_path: string | null;
  subfolder_count: number;
  document_count: number;
}

export const fetchDeletedFolders = () =>
  request<ApiDeletedFolder[]>(`${BASE}/folders/archived`);

export const restoreFolder = (folderId: number) =>
  request<{ id: number }>(`${BASE}/folders/${folderId}/restore`, {
    method: "PATCH",
  });

export const fetchDocuments = (folderId: number) =>
  request<ApiDocument[]>(`${BASE}/folders/${folderId}/documents`);

export const uploadDocument = (formData: FormData) =>
  request<ApiDocument>(`${BASE}/documents`, { method: "POST", body: formData });

export const uploadNewVersion = (documentId: number, formData: FormData) =>
  request<ApiDocument>(`${BASE}/documents/${documentId}/versions`, {
    method: "POST",
    body: formData,
  });

// Edit name / expiry date / last updated date without uploading a new file.
export const updateDocument = (
  documentId: number,
  data: {
    name?: string;
    expiryDate?: string | null;
    lastUpdatedDate?: string | null;
  },
) =>
  request<ApiDocument>(`${BASE}/documents/${documentId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

export const fetchVersions = (documentId: number) =>
  request<ApiVersion[]>(`${BASE}/documents/${documentId}/versions`);

export const fetchFileUrl = async (
  documentId: number,
  mode: "view" | "download",
  versionId?: number,
) => {
  const qs = new URLSearchParams({ mode });
  if (versionId) qs.set("versionId", String(versionId));
  const { url } = await request<{ url: string }>(
    `${BASE}/documents/${documentId}/url?${qs}`,
  );
  return url;
};

export const archiveDocument = (documentId: number) =>
  request<{ id: number }>(`${BASE}/documents/${documentId}/archive`, {
    method: "PATCH",
  });

export const fetchEmployees = () =>
  request<ApiEmployee[]>(`${API_BASE}/employees`);

export async function downloadFolderZip(folder: ApiFolder) {
  const res = await authFetch(`${BASE}/folders/${folder.id}/download`);
  if (!res.ok) throw new Error("Failed to download folder");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${folder.name}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const fetchArchivedDocuments = () =>
  request<ApiArchivedDocument[]>(`${BASE}/archived`);

export const restoreDocument = (documentId: number) =>
  request<{ id: number }>(`${BASE}/documents/${documentId}/restore`, {
    method: "PATCH",
  });