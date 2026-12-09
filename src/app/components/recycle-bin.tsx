import { useEffect, useMemo, useState } from "react";
import {
  Trash2,
  RotateCcw,
  FileText,
  Folder,
  Users,
  Search,
  Clock,
  CheckCircle2,
  Loader2,
  Heart,
  ShieldCheck,
  GraduationCap,
  Scale,
  AlertTriangle,
  AlertCircle,
} from "lucide-react";

import { useRecycleBin } from "../contexts/recycle-bin-context";
import { useAuth } from "../contexts/auth-context";
import {
  fetchArchivedDocuments,
  fetchDeletedFolders,
  restoreDocument,
  restoreFolder,
} from "../../api/documentLibrary";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";
const RETENTION_DAYS = 30;

/**
 * Base paths of each module's router. Each one must expose
 *   GET  <path>/archived          (RSS staff)
 *   POST <path>/:id/restore       (RSS staff)
 * >>> Check these against your app.use("/...", router) lines. <<<
 */
const PATHS = {
  medical: "/medicals",
  ppe: "/ppe/transactions",
  training: "/training-records",
  legal: "/legal-appointments",
  risk: "/risk-assessments",
  incident: "/api/incidents",
} as const;

type ServerSource =
  | "document"
  | "folder"
  | "medical"
  | "ppe"
  | "training"
  | "legal"
  | "risk"
  | "incident";
type Source = ServerSource | "local";
type Filter = "all" | Source;

interface BinRow {
  key: string;
  source: Source;
  id: string | number;
  name: string;
  kind: string;
  subtitle: string;
  deletedAt: string;
  /** Days left before permanent deletion (PPE only). */
  daysLeft?: number;
}

const EXAM_TYPE_LABELS: Record<string, string> = {
  "pre-placement": "Pre-Placement",
  periodic: "Periodic (Annual)",
  exit: "Exit",
  "return-to-work": "Return to Work",
};

const INCIDENT_TYPE_LABELS: Record<string, string> = {
  incident: "Incident",
  ncr: "NCR",
  injury: "Injury",
};

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleDateString("en-ZA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const initials = (name: string) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0]?.toUpperCase())
    .join("");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const join = (...parts: (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join(" · ");

const daysLeftFrom = (deletedAt: string) => {
  const elapsed = (Date.now() - new Date(deletedAt).getTime()) / 86_400_000;
  return Math.max(0, Math.ceil(RETENTION_DAYS - elapsed));
};

function authHeaders(): Record<string, string> {
  try {
    const stored = localStorage.getItem("sherq_auth");
    const token = stored ? JSON.parse(stored).token : null;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

async function getJson(path: string, failMessage: string) {
  const res = await fetch(`${API_URL}${path}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(failMessage);
  return res.json();
}

async function postRestore(path: string, failMessage: string) {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: authHeaders(),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || body.message || failMessage);
  }
}

/** How each kind of server item becomes a row in the bin. */
const MAPPERS: Record<ServerSource, (r: any) => Omit<BinRow, "key" | "source">> =
  {
    document: (d) => ({
      id: d.id,
      name: d.name,
      kind: "Document",
      subtitle: `${d.folder_path ?? "Unknown folder"} · Rev ${d.current_version}`,
      deletedAt: d.archived_at,
    }),
    folder: (f) => ({
      id: f.id,
      name: f.name,
      kind: "Folder",
      subtitle: `${f.parent_path ?? "Top level"} · ${plural(f.subfolder_count, "subfolder")} · ${plural(f.document_count, "document")}`,
      deletedAt: f.deleted_at,
    }),
    medical: (m) => ({
      id: m.id,
      name: m.employee_name,
      kind: "Medical",
      subtitle: `${EXAM_TYPE_LABELS[m.exam_type] ?? m.exam_type} exam · ${formatDate(m.exam_date)}`,
      deletedAt: m.deleted_at,
    }),
    ppe: (p) => ({
      id: p.id,
      name: p.employee_name,
      kind: "PPE",
      subtitle: `${p.ppe_item_name} · issued ${formatDate(p.issue_date)}`,
      deletedAt: p.deleted_at,
      daysLeft: daysLeftFrom(p.deleted_at),
    }),
    training: (t) => ({
      id: t.id,
      name: t.employee_name,
      kind: "Training",
      subtitle: join(t.certificate_name, t.provider, t.site_location),
      deletedAt: t.deleted_at,
    }),
    legal: (a) => ({
      id: a.id,
      name: a.employee_name,
      kind: "Legal Appointment",
      subtitle: join(a.appointment_type, a.site_name),
      deletedAt: a.deleted_at,
    }),
    risk: (r) => ({
      id: r.id,
      name: r.assessment_name || "Untitled assessment",
      kind: "Risk Assessment",
      subtitle: join(r.reference_no, r.linked_site),
      deletedAt: r.deleted_at,
    }),
    incident: (i) => ({
      id: i.id,
      name: i.title || `Untitled ${INCIDENT_TYPE_LABELS[i.type] ?? "record"}`,
      kind: INCIDENT_TYPE_LABELS[i.type] ?? "Incident",
      subtitle: join(i.category || i.description, i.site),
      deletedAt: i.deleted_at,
    }),
  };

const RESTORE_URL: Partial<Record<ServerSource, (id: string | number) => string>> =
  {
    medical: (id) => `${PATHS.medical}/${id}/restore`,
    ppe: (id) => `${PATHS.ppe}/${id}/restore`,
    training: (id) => `${PATHS.training}/${id}/restore`,
    legal: (id) => `${PATHS.legal}/${id}/restore`,
    risk: (id) => `${PATHS.risk}/${id}/restore`,
    incident: (id) => `${PATHS.incident}/${id}/restore`,
  };

const TABS: { id: Filter; label: string; icon: any }[] = [
  { id: "all", label: "All", icon: Trash2 },
  { id: "document", label: "Documents", icon: FileText },
  { id: "folder", label: "Folders", icon: Folder },
  { id: "medical", label: "Medicals", icon: Heart },
  { id: "ppe", label: "PPE", icon: ShieldCheck },
  { id: "training", label: "Training", icon: GraduationCap },
  { id: "legal", label: "Legal Appointments", icon: Scale },
  { id: "risk", label: "Risk Assessments", icon: AlertTriangle },
  { id: "incident", label: "Incidents", icon: AlertCircle },
  { id: "local", label: "Workforce", icon: Users },
];

const emptyArchive = (): Record<ServerSource, any[]> => ({
  document: [],
  folder: [],
  medical: [],
  ppe: [],
  training: [],
  legal: [],
  risk: [],
  incident: [],
});

export function RecycleBin() {
  const { items: localItems, restoreItem } = useRecycleBin();
  const { user } = useAuth();
  // The server-side bins are RSS-only (clients get a 403), so clients
  // are not sent to fetch them.
  const isStaff = user?.role === "rss_staff";

  const [archived, setArchived] = useState(emptyArchive);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!user) return;
    if (!isStaff) {
      setLoading(false);
      return;
    }

    (async () => {
      const loaders: [ServerSource, Promise<any[]>, string][] = [
        ["document", fetchArchivedDocuments(), "Failed to load archived documents"],
        ["folder", fetchDeletedFolders(), "Failed to load deleted folders"],
        [
          "medical",
          getJson(`${PATHS.medical}/archived`, "Failed to load deleted medical records"),
          "Failed to load deleted medical records",
        ],
        [
          "ppe",
          getJson(`${PATHS.ppe}/archived`, "Failed to load deleted PPE records"),
          "Failed to load deleted PPE records",
        ],
        [
          "training",
          getJson(`${PATHS.training}/archived`, "Failed to load deleted training records"),
          "Failed to load deleted training records",
        ],
        [
          "legal",
          getJson(`${PATHS.legal}/archived`, "Failed to load deleted legal appointments"),
          "Failed to load deleted legal appointments",
        ],
        [
          "risk",
          getJson(`${PATHS.risk}/archived`, "Failed to load deleted risk assessments"),
          "Failed to load deleted risk assessments",
        ],
        [
          "incident",
          getJson(`${PATHS.incident}/archived`, "Failed to load deleted incident records"),
          "Failed to load deleted incident records",
        ],
      ];

      const results = await Promise.allSettled(loaders.map(([, p]) => p));
      const next = emptyArchive();
      const problems: string[] = [];

      results.forEach((r, i) => {
        const [source, , failMessage] = loaders[i];
        if (r.status === "fulfilled" && Array.isArray(r.value)) {
          next[source] = r.value;
        } else {
          problems.push(
            (r.status === "rejected" && r.reason?.message) || failMessage,
          );
        }
      });

      setArchived(next);
      if (problems.length) setError(problems.join(" · "));
      setLoading(false);
    })();
  }, [user, isStaff]);

  const rows: BinRow[] = useMemo(() => {
    const serverRows: BinRow[] = (
      Object.keys(MAPPERS) as ServerSource[]
    ).flatMap((source) =>
      archived[source].map((raw) => ({
        key: `${source}-${raw.id}`,
        source,
        ...MAPPERS[source](raw),
      })),
    );

    const localRows: BinRow[] = localItems.map((i) => ({
      key: `local-${i.id}`,
      source: "local",
      id: i.id,
      name: i.name,
      kind: i.type,
      subtitle:
        [i.data?.jobTitle, i.data?.siteLocation].filter(Boolean).join(" · ") ||
        i.type,
      deletedAt: i.deletedAt,
    }));

    return [...serverRows, ...localRows].sort(
      (a, b) =>
        new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime(),
    );
  }, [archived, localItems]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows.length };
    rows.forEach((r) => {
      c[r.source] = (c[r.source] ?? 0) + 1;
    });
    return c;
  }, [rows]);

  const visible = rows.filter((r) => {
    if (filter !== "all" && r.source !== filter) return false;
    const q = search.trim().toLowerCase();
    return (
      !q ||
      r.name.toLowerCase().includes(q) ||
      r.subtitle.toLowerCase().includes(q)
    );
  });

  const handleRestore = async (row: BinRow) => {
    setNotice("");
    setError("");

    if (row.source === "local") {
      restoreItem(String(row.id));
      setNotice(`“${row.name}” removed from the recycle bin.`);
      return;
    }

    setRestoringKey(row.key);
    try {
      if (row.source === "document") {
        await restoreDocument(Number(row.id));
      } else if (row.source === "folder") {
        await restoreFolder(Number(row.id));
      } else {
        const url = RESTORE_URL[row.source]!(row.id);
        await postRestore(url, `Failed to restore ${row.kind.toLowerCase()}`);
      }

      setArchived((prev) => ({
        ...prev,
        [row.source]: prev[row.source as ServerSource].filter(
          (x) => x.id !== row.id,
        ),
      }));
      setNotice(
        row.source === "folder"
          ? `Folder “${row.name}” was restored with its subfolders and documents.`
          : `${row.kind} “${row.name}” was restored.`,
      );
    } catch (e: any) {
      setError(e.message || "Failed to restore item");
    } finally {
      setRestoringKey(null);
    }
  };

  const isIconRow = (s: Source) =>
    s === "document" || s === "folder" || s === "risk" || s === "incident";

  const rowIcon = (s: Source) => {
    const Icon = TABS.find((t) => t.id === s)?.icon ?? FileText;
    return <Icon className="size-5" style={{ color: "var(--brand-blue)" }} />;
  };

  return (
    <div
      className="h-full overflow-y-auto p-8"
      style={{ backgroundColor: "var(--background)" }}
    >
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <div className="flex items-center gap-4 mb-6">
          <div
            className="size-12 rounded-xl flex items-center justify-center"
            style={{ backgroundColor: "var(--brand-blue)10" }}
          >
            <Trash2 className="size-6" style={{ color: "var(--brand-blue)" }} />
          </div>
          <div>
            <h1 className="text-3xl" style={{ color: "var(--white)" }}>
              Recycle Bin
            </h1>
            <p className="text-sm mt-1" style={{ color: "var(--grey-500)" }}>
              Deleted PPE records are permanently removed after {RETENTION_DAYS}{" "}
              days. Everything else is kept indefinitely. Restore anything you
              need.
            </p>
          </div>
        </div>

        {!isStaff && user && (
          <div
            className="mb-4 px-4 py-3 rounded-lg border-l-4 text-sm"
            style={{
              backgroundColor: "var(--brand-blue)10",
              borderColor: "var(--brand-blue)",
              color: "var(--grey-900)",
            }}
          >
            Items you delete are kept safely. RSS staff can restore them if you
            need something back.
          </div>
        )}

        {/* Summary cards */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mb-6">
          {TABS.map(({ id, label, icon: Icon }) => (
            <div
              key={id}
              className="rounded-lg border p-4 flex items-center gap-4"
              style={{
                backgroundColor: "white",
                borderColor: "var(--grey-200)",
              }}
            >
              <div
                className="size-10 rounded-lg flex items-center justify-center"
                style={{ backgroundColor: "var(--grey-100)" }}
              >
                <Icon className="size-5" style={{ color: "var(--grey-600)" }} />
              </div>
              <div className="min-w-0">
                <p
                  className="text-2xl font-medium"
                  style={{ color: "var(--grey-900)" }}
                >
                  {counts[id] ?? 0}
                </p>
                <p
                  className="text-xs truncate"
                  style={{ color: "var(--grey-500)" }}
                >
                  {id === "all" ? "Total items" : label}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Toolbar */}
        <div
          className="rounded-lg border p-3 mb-4 flex items-center justify-between gap-3 flex-wrap"
          style={{ backgroundColor: "white", borderColor: "var(--grey-200)" }}
        >
          <div className="flex items-center gap-1 flex-wrap">
            {TABS.map((t) => {
              const active = filter === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setFilter(t.id)}
                  className="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors"
                  style={{
                    backgroundColor: active
                      ? "var(--brand-blue)10"
                      : "transparent",
                    color: active ? "var(--brand-blue)" : "var(--grey-600)",
                  }}
                >
                  {t.label}
                  <span className="ml-1.5 text-xs opacity-70">
                    {counts[t.id] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search
              className="size-4 absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: "var(--grey-400)" }}
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search deleted items…"
              className="pl-9 pr-3 py-2 rounded-lg border outline-none text-sm w-64"
              style={{
                borderColor: "var(--grey-200)",
                color: "var(--grey-900)",
              }}
            />
          </div>
        </div>

        {/* Feedback */}
        {notice && (
          <div
            className="mb-4 px-4 py-3 rounded-lg border-l-4 flex items-center gap-2 text-sm"
            style={{
              backgroundColor: "var(--compliance-success)10",
              borderColor: "var(--compliance-success)",
              color: "var(--grey-900)",
            }}
          >
            <CheckCircle2
              className="size-4"
              style={{ color: "var(--compliance-success)" }}
            />
            {notice}
          </div>
        )}
        {error && (
          <p
            className="mb-4 text-sm"
            style={{ color: "var(--compliance-danger)" }}
          >
            {error}
          </p>
        )}

        {/* List */}
        {loading ? (
          <div
            className="rounded-lg border p-16 text-center"
            style={{ backgroundColor: "white", borderColor: "var(--grey-200)" }}
          >
            <Loader2
              className="size-8 mx-auto animate-spin"
              style={{ color: "var(--grey-400)" }}
            />
          </div>
        ) : visible.length === 0 ? (
          <div
            className="rounded-lg border p-16 text-center"
            style={{ backgroundColor: "white", borderColor: "var(--grey-200)" }}
          >
            <div
              className="size-16 rounded-full mx-auto mb-4 flex items-center justify-center"
              style={{ backgroundColor: "var(--grey-100)" }}
            >
              <Trash2 className="size-8" style={{ color: "var(--grey-400)" }} />
            </div>
            <p className="text-lg" style={{ color: "var(--grey-700)" }}>
              {rows.length === 0
                ? "Recycle bin is empty"
                : "No items match your filter"}
            </p>
            <p className="text-sm mt-1" style={{ color: "var(--grey-500)" }}>
              {rows.length === 0
                ? "Deleted records, documents and folders will show up here."
                : "Try a different tab or search term."}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {visible.map((row) => {
              const restoring = restoringKey === row.key;
              const expiringSoon =
                row.daysLeft !== undefined && row.daysLeft <= 7;

              return (
                <div
                  key={row.key}
                  className="rounded-lg border p-4 flex items-center justify-between gap-4 transition-shadow hover:shadow-sm"
                  style={{
                    backgroundColor: "white",
                    borderColor: "var(--grey-200)",
                  }}
                >
                  <div className="flex items-center gap-4 min-w-0">
                    {isIconRow(row.source) ? (
                      <div
                        className="size-10 rounded-lg flex items-center justify-center flex-shrink-0"
                        style={{ backgroundColor: "var(--brand-blue)10" }}
                      >
                        {rowIcon(row.source)}
                      </div>
                    ) : (
                      <div
                        className="size-10 rounded-full flex items-center justify-center text-white text-sm font-semibold flex-shrink-0"
                        style={{ backgroundColor: "var(--grey-400)" }}
                      >
                        {initials(row.name)}
                      </div>
                    )}

                    <div className="min-w-0">
                      <p
                        className="font-medium truncate"
                        style={{ color: "var(--grey-900)" }}
                      >
                        {row.name}
                      </p>
                      <p
                        className="text-xs mt-0.5 truncate"
                        style={{ color: "var(--grey-500)" }}
                      >
                        {row.subtitle}
                      </p>
                      <p
                        className="text-xs mt-0.5 flex items-center gap-1"
                        style={{ color: "var(--grey-400)" }}
                      >
                        <Clock className="size-3" />
                        Deleted {formatDateTime(row.deletedAt)}
                        {row.daysLeft !== undefined && (
                          <span
                            className="ml-2 font-medium"
                            style={{
                              color: expiringSoon
                                ? "var(--compliance-danger)"
                                : "var(--grey-500)",
                            }}
                          >
                            · Permanently deleted in {row.daysLeft}{" "}
                            {row.daysLeft === 1 ? "day" : "days"}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 flex-shrink-0">
                    <span
                      className="px-2.5 py-1 rounded-full text-xs font-medium capitalize"
                      style={{
                        backgroundColor: "var(--grey-100)",
                        color: "var(--grey-600)",
                      }}
                    >
                      {row.kind}
                    </span>
                    <button
                      onClick={() => handleRestore(row)}
                      disabled={restoring}
                      className="px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-1.5 text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                      style={{ backgroundColor: "var(--brand-blue)" }}
                    >
                      {restoring ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <RotateCcw className="size-4" />
                      )}
                      Restore
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}