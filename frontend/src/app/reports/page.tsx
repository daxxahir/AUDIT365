"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, Copy, Download, Eye, FileCode2, FileText, Pencil, Play, Plus, Printer, Save, Trash2, X } from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { DeleteConfirmDialog, type DeleteMode } from "@/components/DeleteConfirmDialog";
import { EmptyState, LoadingState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { StandardTabs } from "@/components/StandardTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { useClientWorkspace } from "@/contexts/ClientContext";
import { apiFetch, getStoredTokens } from "@/services/api";

interface ClientOption {
  id: string;
  company_name: string;
}

interface ReportTemplate {
  id: string;
  client_id: string | null;
  name: string;
  description: string | null;
  report_type: string;
  html_template: string;
  selected_fields: string[];
  is_default: boolean;
  is_active: boolean;
  version: number;
}

interface ReportSchedule {
  id: string;
  client_id: string;
  template_id: string;
  name: string;
  frequency: "monthly" | "quarterly" | "yearly";
  timezone: string;
  is_active: boolean;
  next_run_at: string;
  last_run_at: string | null;
}

interface ReportRun {
  id: string;
  client_id: string;
  template_id: string;
  template_version: number;
  report_type: string;
  title: string;
  period_start: string;
  period_end: string;
  status: string;
  rendered_html?: string | null;
  created_at: string;
}

interface ReportField {
  key: string;
  label: string;
  group: string;
  type: string;
  description: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "/api/v1";
const EXECUTIVE_TEMPLATE_NAME = "Cypraon 1-Page Executive Audit Report";

export default function ReportsPage() {
  const { activeClientId, isAllClients, workspaceVersion } = useClientWorkspace();
  const [tab, setTab] = useState<"runs" | "schedules" | "templates">("runs");
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [templates, setTemplates] = useState<ReportTemplate[]>([]);
  const [schedules, setSchedules] = useState<ReportSchedule[]>([]);
  const [runs, setRuns] = useState<ReportRun[]>([]);
  const [fields, setFields] = useState<ReportField[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Filters
  const [filterClient, setFilterClient] = useState(activeClientId);
  const [filterType, setFilterType] = useState("all");

  useEffect(() => {
    setFilterClient(activeClientId);
    if (!isAllClients) {
      setGenClientId(activeClientId);
      setSchClientId(activeClientId);
    }
  }, [activeClientId, isAllClients, workspaceVersion]);

  // Generate form
  const [genClientId, setGenClientId] = useState("");
  const [genTemplateId, setGenTemplateId] = useState("");
  const [genType, setGenType] = useState<"monthly" | "quarterly" | "yearly" | "custom">("monthly");
  const [genStart, setGenStart] = useState("");
  const [genEnd, setGenEnd] = useState("");

  // Schedule form
  const [schClientId, setSchClientId] = useState("");
  const [schTemplateId, setSchTemplateId] = useState("");
  const [schName, setSchName] = useState("");
  const [schFreq, setSchFreq] = useState<"monthly" | "quarterly" | "yearly">("monthly");

  // Template editor
  const [activeTplId, setActiveTplId] = useState("");
  const [tplName, setTplName] = useState("");
  const [tplHtml, setTplHtml] = useState("");
  const [tplReportType, setTplReportType] = useState<"monthly" | "quarterly" | "yearly" | "custom" | "executive_summary">("monthly");
  const [tplClientId, setTplClientId] = useState("");
  const [isCreatingTemplate, setIsCreatingTemplate] = useState(false);
  const [isEditingTemplate, setIsEditingTemplate] = useState(false);
  const [inlinePreviewHtml, setInlinePreviewHtml] = useState<string | null>(null);
  const [inlinePreviewLoading, setInlinePreviewLoading] = useState(false);
  const [inlinePreviewError, setInlinePreviewError] = useState<string | null>(null);
  const [previewRefreshKey, setPreviewRefreshKey] = useState(0);

  // Delete confirmation state (supports soft & hard delete for runs, schedules, and templates)
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: "run"; id: string; label: string }
    | { kind: "schedule"; id: string; label: string }
    | { kind: "template"; id: string; label: string }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  // Preview modal
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState("Report Preview");
  const printCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      printCleanupRef.current?.();
    };
  }, []);

  const handlePrintPreview = useCallback((html: string) => {
    printCleanupRef.current?.();

    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-modals allow-same-origin");
    iframe.setAttribute("aria-hidden", "true");
    iframe.title = "Report Print Frame";
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.style.opacity = "0";
    iframe.style.pointerEvents = "none";

    let printed = false;
    let cleaned = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      iframe.remove();
      if (printCleanupRef.current === cleanup) {
        printCleanupRef.current = null;
      }
    };

    printCleanupRef.current = cleanup;
    fallbackTimer = setTimeout(cleanup, 60_000);

    iframe.addEventListener("load", () => {
      if (printed || cleaned) return;
      printed = true;
      const win = iframe.contentWindow;
      if (!win) {
        cleanup();
        return;
      }
      win.addEventListener("afterprint", cleanup, { once: true });
      try {
        win.focus();
        win.print();
      } catch {
        cleanup();
      }
    });

    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cl, tpls, schs, rns, fldRes] = await Promise.all([
        apiFetch<ClientOption[]>("/clients").catch(() => [] as ClientOption[]),
        apiFetch<ReportTemplate[]>("/report-templates").catch(() => [] as ReportTemplate[]),
        apiFetch<ReportSchedule[]>("/report-schedules").catch(() => [] as ReportSchedule[]),
        apiFetch<ReportRun[]>("/report-runs").catch(() => [] as ReportRun[]),
        apiFetch<{ fields: ReportField[] }>("/reports/fields").catch(() => ({ fields: [] })),
      ]);
      setClients(cl);
      setTemplates(tpls);
      setSchedules(schs);
      setRuns(rns);
      setFields(fldRes.fields);
      if (cl.length > 0) {
        setGenClientId((p) => p || cl[0].id);
        setSchClientId((p) => p || cl[0].id);
      }
      if (tpls.length > 0) {
        const preferredTpl =
          tpls.find((t) => t.name === EXECUTIVE_TEMPLATE_NAME) ||
          tpls.find((t) => t.is_default) ||
          tpls[0];
        setGenTemplateId((p) => (p && tpls.some((t) => t.id === p) ? p : preferredTpl.id));
        setSchTemplateId((p) => (p && tpls.some((t) => t.id === p) ? p : preferredTpl.id));
        if (!activeTplId || !tpls.some((t) => t.id === activeTplId)) {
          setActiveTplId(preferredTpl.id);
          setTplName(preferredTpl.name);
          setTplHtml(preferredTpl.html_template);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load reporting workspace");
    } finally {
      setLoading(false);
    }
  }, [activeTplId]);

  useEffect(() => {
    void load();
  }, [load]);

  const previewClientId = genClientId || clients[0]?.id || "";

  useEffect(() => {
    if (tab !== "templates" || isEditingTemplate || !activeTplId) return;
    if (!previewClientId) {
      setInlinePreviewHtml(tplHtml || null);
      setInlinePreviewError(null);
      return;
    }
    let cancelled = false;
    setInlinePreviewLoading(true);
    setInlinePreviewError(null);
    apiFetch<{ html: string }>(
      `/report-templates/${activeTplId}/preview?client_id=${previewClientId}&report_type=monthly`,
      { method: "POST" },
    )
      .then((res) => {
        if (!cancelled) {
          setInlinePreviewHtml(res.html);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setInlinePreviewError(err instanceof Error ? err.message : "Preview failed");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setInlinePreviewLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tab, isEditingTemplate, activeTplId, previewClientId, previewRefreshKey, tplHtml]);

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c.company_name])), [clients]);
  const tplMap = useMemo(() => new Map(templates.map((t) => [t.id, t.name])), [templates]);

  const filteredRuns = useMemo(() => {
    return runs.filter((r) => {
      if (filterClient !== "all" && r.client_id !== filterClient) return false;
      if (filterType !== "all" && r.report_type !== filterType) return false;
      return true;
    });
  }, [runs, filterClient, filterType]);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const body: Record<string, unknown> = {
        client_id: genClientId,
        template_id: genTemplateId || null,
        report_type: genType,
      };
      if (genType === "custom" && genStart && genEnd) {
        body.period_start = new Date(genStart).toISOString();
        body.period_end = new Date(genEnd).toISOString();
      }
      const run = await apiFetch<ReportRun>("/report-runs/generate", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setMessage(`Report "${run.title}" generated.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate report");
    }
  }

  async function openRunPreview(run: ReportRun) {
    try {
      const full = await apiFetch<ReportRun>(`/report-runs/${run.id}`);
      setPreviewTitle(full.title);
      setPreviewHtml(full.rendered_html || "<p>No rendered content.</p>");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load preview");
    }
  }

  async function downloadRun(run: ReportRun) {
    const { access } = getStoredTokens();
    const res = await fetch(`${API_BASE}/report-runs/${run.id}/download`, {
      headers: access ? { Authorization: `Bearer ${access}` } : {},
    });
    if (!res.ok) {
      setError("Failed to download report");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cypraon-${run.report_type}-${run.period_start.slice(0, 10)}.html`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCreateSchedule(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiFetch("/report-schedules", {
        method: "POST",
        body: JSON.stringify({
          client_id: schClientId,
          template_id: schTemplateId,
          name: schName.trim(),
          frequency: schFreq,
        }),
      });
      setSchName("");
      setMessage("Automated report schedule created.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create schedule");
    }
  }

  async function handleRunScheduleNow(id: string) {
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/report-schedules/${id}/run-now`, { method: "POST" });
      setMessage("Scheduled report executed.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run schedule");
    }
  }

  async function confirmDeleteReportItem(mode: DeleteMode) {
    if (!pendingDelete) return;
    setDeleting(true);
    setError(null);
    setMessage(null);
    try {
      const endpoint =
        pendingDelete.kind === "run"
          ? `/report-runs/${pendingDelete.id}?mode=${mode}`
          : pendingDelete.kind === "schedule"
            ? `/report-schedules/${pendingDelete.id}?mode=${mode}`
            : `/report-templates/${pendingDelete.id}?mode=${mode}`;
      await apiFetch(endpoint, { method: "DELETE" });
      const kindLabel =
        pendingDelete.kind === "run"
          ? "report"
          : pendingDelete.kind === "schedule"
            ? "schedule"
            : "template";
      setMessage(
        mode === "soft"
          ? `Archived ${kindLabel} "${pendingDelete.label}".`
          : `Permanently deleted ${kindLabel} "${pendingDelete.label}".`,
      );
      if (pendingDelete.kind === "template" && activeTplId === pendingDelete.id) {
        setActiveTplId("");
        setTplName("");
        setTplHtml("");
      }
      setPendingDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete item");
    } finally {
      setDeleting(false);
    }
  }

  function handleStartNewTemplate() {
    const starter = templates.find((t) => t.is_default) || templates[0];
    setIsCreatingTemplate(true);
    setIsEditingTemplate(true);
    setActiveTplId("");
    setTplName("New Custom Audit Template");
    setTplReportType("monthly");
    setTplClientId(isAllClients ? "" : activeClientId);
    setTplHtml(
      starter?.html_template ||
        `<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8" /><title>{{client.company_name}} — Audit Report</title></head>\n<body>\n  <h1>{{client.company_name}} — {{report.type}} Report</h1>\n  <p>Period: {{period.label}} | Ref: {{report.ref_id}}</p>\n  <p>{{summary.executive}}</p>\n  {{systems_table}}\n  {{alerts_table}}\n  {{findings_table}}\n</body>\n</html>`,
    );
    setError(null);
    setMessage(null);
  }

  async function handleCreateTemplate() {
    if (!tplName.trim() || !tplHtml.trim()) {
      setError("Template name and HTML content are required.");
      return;
    }
    setError(null);
    setMessage(null);
    try {
      const created = await apiFetch<ReportTemplate>("/report-templates", {
        method: "POST",
        body: JSON.stringify({
          client_id: tplClientId || null,
          name: tplName.trim(),
          report_type: tplReportType,
          html_template: tplHtml,
          selected_fields: fields.map((f) => f.key),
        }),
      });
      setIsCreatingTemplate(false);
      setIsEditingTemplate(false);
      setActiveTplId(created.id);
      setTplName(created.name);
      setTplHtml(created.html_template);
      setMessage(`Template "${created.name}" created.`);
      setPreviewRefreshKey((k) => k + 1);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create template");
    }
  }

  async function handleSaveTemplate() {
    if (isCreatingTemplate) {
      await handleCreateTemplate();
      return;
    }
    if (!activeTplId) return;
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/report-templates/${activeTplId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: tplName, html_template: tplHtml }),
      });
      setMessage("Template saved (new version recorded; historical reports remain unchanged).");
      setPreviewRefreshKey((k) => k + 1);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save template");
    }
  }

  async function handleDuplicateTemplate(id: string) {
    setError(null);
    const copy = await apiFetch<ReportTemplate>(`/report-templates/${id}/duplicate`, { method: "POST" });
    setIsCreatingTemplate(false);
    setActiveTplId(copy.id);
    setTplName(copy.name);
    setTplHtml(copy.html_template);
    setMessage(`Duplicated template as "${copy.name}".`);
    await load();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports &amp; Automated Scheduling"
        subtitle="Client-wise monthly, quarterly, and yearly audit reports powered by the Cypraon dynamic HTML template engine."
      />

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}

      <StandardTabs
        ariaLabel="Reports sections"
        activeTab={tab}
        onTabChange={setTab}
        tabs={[
          { id: "runs", label: "Generated Reports", count: runs.length, icon: FileText },
          { id: "schedules", label: "Automated Schedules", count: schedules.length, icon: CalendarClock },
          { id: "templates", label: "HTML Templates", count: templates.length, icon: FileCode2 },
        ]}
      />

      {loading ? (
        <LoadingState label="Loading reporting engine..." />
      ) : tab === "runs" ? (
        <div className="space-y-4">
          <form onSubmit={handleGenerate} className="vx-card p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Client</label>
              <select required value={genClientId} onChange={(e) => setGenClientId(e.target.value)} className="vx-input">
                {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Template</label>
              <select value={genTemplateId} onChange={(e) => setGenTemplateId(e.target.value)} className="vx-input">
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name} (v{t.version})</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Period Type</label>
              <select value={genType} onChange={(e) => setGenType(e.target.value as typeof genType)} className="vx-input">
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="yearly">Yearly</option>
                <option value="custom">Custom Range</option>
              </select>
            </div>
            {genType === "custom" ? (
              <div className="flex gap-2">
                <input type="date" required value={genStart} onChange={(e) => setGenStart(e.target.value)} className="vx-input" />
                <input type="date" required value={genEnd} onChange={(e) => setGenEnd(e.target.value)} className="vx-input" />
              </div>
            ) : (
              <div className="text-xs text-slate-500 pb-2">Uses current calendar {genType} window</div>
            )}
            <button type="submit" className="vx-btn-primary">
              <Plus className="h-3.5 w-3.5" />
              <span>Generate Report</span>
            </button>
          </form>

          <div className="flex flex-wrap gap-2">
            <select value={filterClient} onChange={(e) => setFilterClient(e.target.value)} className="vx-input w-auto min-w-[160px]">
              <option value="all">All Clients</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
            </select>
            <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="vx-input w-auto min-w-[140px]">
              <option value="all">All Periods</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="yearly">Yearly</option>
              <option value="custom">Custom</option>
            </select>
          </div>

          {filteredRuns.length === 0 ? (
            <EmptyState title="No reports generated yet" description="Generate an on-demand report above or configure an automated schedule." />
          ) : (
            <div className="vx-table-wrap">
              <table className="w-full text-[13px] text-left">
                <thead className="vx-thead">
                  <tr>
                    <th className="px-3.5 py-2.5">Report Title</th>
                    <th className="px-3.5 py-2.5">Client</th>
                    <th className="px-3.5 py-2.5">Period</th>
                    <th className="px-3.5 py-2.5">Status</th>
                    <th className="px-3.5 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRuns.map((r) => (
                    <tr key={r.id} className="vx-tr">
                      <td className="px-3.5 py-2.5 font-medium text-slate-900">
                        <div>{r.title}</div>
                        <div className="text-[11px] text-slate-500">Template v{r.template_version} · {r.report_type}</div>
                      </td>
                      <td className="px-3.5 py-2.5 text-slate-700">{clientMap.get(r.client_id) || "Client"}</td>
                      <td className="px-3.5 py-2.5 text-xs text-slate-500 tabular-nums">
                        {r.period_start.slice(0, 10)} → {r.period_end.slice(0, 10)}
                      </td>
                      <td className="px-3.5 py-2.5"><StatusBadge value={r.status} /></td>
                      <td className="px-3.5 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        <button type="button" onClick={() => void openRunPreview(r)} className="vx-btn-secondary">
                          <Eye className="h-3 w-3" />
                          <span>Preview</span>
                        </button>
                        <button type="button" onClick={() => void downloadRun(r)} className="vx-btn-accent-outline">
                          <Download className="h-3 w-3" />
                          <span>Download</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ kind: "run", id: r.id, label: r.title })}
                          className="vx-btn-danger-outline"
                          aria-label={`Delete report ${r.title}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : tab === "schedules" ? (
        <div className="space-y-4">
          <form onSubmit={handleCreateSchedule} className="vx-card p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Client</label>
              <select required value={schClientId} onChange={(e) => setSchClientId(e.target.value)} className="vx-input">
                {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Template</label>
              <select required value={schTemplateId} onChange={(e) => setSchTemplateId(e.target.value)} className="vx-input">
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Schedule Name</label>
              <input required placeholder="e.g. Monthly Exec Audit" value={schName} onChange={(e) => setSchName(e.target.value)} className="vx-input" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Frequency</label>
              <select value={schFreq} onChange={(e) => setSchFreq(e.target.value as typeof schFreq)} className="vx-input">
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>
            <button type="submit" className="vx-btn-primary">
              <Plus className="h-3.5 w-3.5" />
              <span>Add Schedule</span>
            </button>
          </form>

          {schedules.length === 0 ? (
            <EmptyState title="No automated schedules" description="Configure monthly, quarterly, or yearly client report schedules above." />
          ) : (
            <div className="vx-table-wrap">
              <table className="w-full text-[13px] text-left">
                <thead className="vx-thead">
                  <tr>
                    <th className="px-3.5 py-2.5">Schedule</th>
                    <th className="px-3.5 py-2.5">Client</th>
                    <th className="px-3.5 py-2.5">Frequency</th>
                    <th className="px-3.5 py-2.5">Next Run</th>
                    <th className="px-3.5 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {schedules.map((s) => (
                    <tr key={s.id} className="vx-tr">
                      <td className="px-3.5 py-2.5 font-medium">
                        <div>{s.name}</div>
                        <div className="text-[11px] text-slate-500">{tplMap.get(s.template_id) || "Template"}</div>
                      </td>
                      <td className="px-3.5 py-2.5">{clientMap.get(s.client_id) || "Client"}</td>
                      <td className="px-3.5 py-2.5 capitalize">{s.frequency}</td>
                      <td className="px-3.5 py-2.5 text-xs text-slate-500 tabular-nums">{new Date(s.next_run_at).toLocaleString()}</td>
                      <td className="px-3.5 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        <button type="button" onClick={() => void handleRunScheduleNow(s.id)} className="vx-btn-accent-outline">
                          <Play className="h-3 w-3" />
                          <span>Run Now</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ kind: "schedule", id: s.id, label: s.name })}
                          className="vx-btn-danger-outline"
                          aria-label={`Delete schedule ${s.name}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12 items-start">
          <div className="lg:col-span-4 space-y-2">
            <div className="flex items-center justify-between gap-2 pb-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Templates ({templates.length})
              </span>
              <button type="button" onClick={handleStartNewTemplate} className="vx-btn-primary">
                <Plus className="h-3.5 w-3.5" />
                <span>New Template</span>
              </button>
            </div>
            {templates.map((t) => (
              <div
                key={t.id}
                onClick={() => {
                  setIsCreatingTemplate(false);
                  setActiveTplId(t.id);
                  setTplName(t.name);
                  setTplHtml(t.html_template);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setIsCreatingTemplate(false);
                    setActiveTplId(t.id);
                    setTplName(t.name);
                    setTplHtml(t.html_template);
                  }
                }}
                className={`vx-card p-3.5 cursor-pointer ${!isCreatingTemplate && activeTplId === t.id ? "ring-2 ring-[#102B3F]" : ""}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[13px]">{t.name}</span>
                  <span className="text-[11px] font-mono text-slate-500">v{t.version}</span>
                </div>
                <div className="flex items-center justify-between gap-2 mt-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {t.name === EXECUTIVE_TEMPLATE_NAME && (
                      <span className="inline-flex items-center rounded-full border border-[#BEDBFF] bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-semibold text-[#165188]">
                        1-Page Executive
                      </span>
                    )}
                    {t.is_default ? (
                      <span className="inline-flex items-center rounded-full border border-[#5EE9B5] bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#006045]">
                        Default
                      </span>
                    ) : t.name !== EXECUTIVE_TEMPLATE_NAME ? (
                      <span className="text-[11px] text-slate-500">Custom Template</span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDuplicateTemplate(t.id);
                      }}
                      className="text-[11px] text-[#102B3F] hover:underline inline-flex items-center gap-1"
                    >
                      <Copy className="h-3 w-3" />
                      <span>Duplicate</span>
                    </button>
                    {!t.is_default && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingDelete({ kind: "template", id: t.id, label: t.name });
                        }}
                        className="text-[11px] text-rose-600 hover:text-rose-700 hover:underline inline-flex items-center gap-1"
                        aria-label={`Delete template ${t.name}`}
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="lg:col-span-8 vx-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                <input
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="Template name"
                  className="vx-input max-w-xs font-semibold"
                />
                {isCreatingTemplate && (
                  <>
                    <select
                      value={tplClientId}
                      onChange={(e) => setTplClientId(e.target.value)}
                      className="vx-input w-auto text-xs"
                      aria-label="Template client scope"
                    >
                      <option value="">Global (All Clients)</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>{c.company_name}</option>
                      ))}
                    </select>
                    <select
                      value={tplReportType}
                      onChange={(e) => setTplReportType(e.target.value as typeof tplReportType)}
                      className="vx-input w-auto text-xs"
                      aria-label="Template report type"
                    >
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="yearly">Yearly</option>
                      <option value="custom">Custom</option>
                      <option value="executive_summary">Executive Summary</option>
                    </select>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                {isCreatingTemplate ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreatingTemplate(false);
                      setIsEditingTemplate(false);
                      const fallback = templates[0];
                      if (fallback) {
                        setActiveTplId(fallback.id);
                        setTplName(fallback.name);
                        setTplHtml(fallback.html_template);
                      }
                    }}
                    className="vx-btn-secondary"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Cancel</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setIsEditingTemplate((prev) => !prev)}
                      className="vx-btn-secondary"
                    >
                      {isEditingTemplate ? (
                        <>
                          <Eye className="h-3.5 w-3.5" />
                          <span>Live Preview</span>
                        </>
                      ) : (
                        <>
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Edit Template</span>
                        </>
                      )}
                    </button>
                    {(() => {
                      const activeTpl = templates.find((t) => t.id === activeTplId);
                      return activeTpl && !activeTpl.is_default ? (
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ kind: "template", id: activeTpl.id, label: activeTpl.name })}
                          className="vx-btn-danger-outline"
                          aria-label={`Delete template ${activeTpl.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete</span>
                        </button>
                      ) : null;
                    })()}
                  </>
                )}
                <button type="button" onClick={() => void handleSaveTemplate()} className="vx-btn-primary">
                  <Save className="h-3.5 w-3.5" />
                  <span>{isCreatingTemplate ? "Create Template" : "Save Template"}</span>
                </button>
              </div>
            </div>
            {isEditingTemplate ? (
              <textarea
                value={tplHtml}
                onChange={(e) => setTplHtml(e.target.value)}
                rows={20}
                className="w-full rounded-md border border-slate-300 p-3 font-mono text-xs text-slate-800 focus:border-[#102B3F] focus:outline-none"
              />
            ) : inlinePreviewError ? (
              <AlertBanner variant="error">{inlinePreviewError}</AlertBanner>
            ) : inlinePreviewLoading && !inlinePreviewHtml ? (
              <div className="flex items-center justify-center h-[640px] rounded-md border border-slate-200 bg-[#F8FAFC] text-xs text-slate-500">
                Rendering live preview...
              </div>
            ) : (
              <iframe
                title="Template Live Preview"
                srcDoc={inlinePreviewHtml ?? tplHtml}
                sandbox=""
                className="w-full h-[640px] rounded-md border border-slate-300 bg-[#F1F5F9]"
              />
            )}
          </div>
        </div>
      )}

      {previewHtml !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="font-semibold text-sm text-slate-900">{previewTitle}</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePrintPreview(previewHtml)}
                  className="vx-btn-secondary"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print / Save PDF</span>
                </button>
                <button type="button" onClick={() => setPreviewHtml(null)} className="p-1.5 rounded hover:bg-slate-100" aria-label="Close preview">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <iframe title="Report Preview" srcDoc={previewHtml} sandbox="" className="flex-1 w-full bg-[#F1F5F9]" />
          </div>
        </div>
      )}

      <DeleteConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.kind === "run"
            ? "Delete Generated Report"
            : pendingDelete?.kind === "schedule"
              ? "Delete Report Schedule"
              : "Delete Report Template"
        }
        itemName={pendingDelete?.label}
        description={
          pendingDelete?.kind === "run"
            ? "Choose whether to archive this report (soft delete) or permanently remove it from the database."
            : pendingDelete?.kind === "schedule"
              ? "Choose whether to deactivate this schedule (soft delete) or permanently remove it."
              : "Choose whether to archive this template (soft delete) or permanently remove it from the database."
        }
        supportsSoftDelete
        defaultMode="soft"
        softLabel={
          pendingDelete?.kind === "run"
            ? "Soft Delete (Archive Report)"
            : pendingDelete?.kind === "schedule"
              ? "Soft Delete (Pause Schedule)"
              : "Soft Delete (Archive Template)"
        }
        softDescription={
          pendingDelete?.kind === "run"
            ? "Marks the report as archived while retaining its audit history."
            : pendingDelete?.kind === "schedule"
              ? "Deactivates the schedule without deleting historical configuration."
              : "Hides the template from active lists while preserving historical reports that used it."
        }
        hardLabel="Hard Delete (Permanent)"
        hardDescription="Permanently deletes this record from the database. Cannot be undone."
        busy={deleting}
        onConfirm={(mode) => void confirmDeleteReportItem(mode)}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
