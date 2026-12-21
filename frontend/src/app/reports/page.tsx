"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, Copy, Download, Eye, FileCode2, FileText, Play, Plus, Save, Trash2, X } from "lucide-react";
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

  // Delete confirmation state (supports soft & hard delete for runs and schedules)
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: "run"; id: string; label: string }
    | { kind: "schedule"; id: string; label: string }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  // Preview modal
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState("Report Preview");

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
        setGenTemplateId((p) => p || tpls[0].id);
        setSchTemplateId((p) => p || tpls[0].id);
        if (!activeTplId) {
          setActiveTplId(tpls[0].id);
          setTplName(tpls[0].name);
          setTplHtml(tpls[0].html_template);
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
          : `/report-schedules/${pendingDelete.id}?mode=${mode}`;
      await apiFetch(endpoint, { method: "DELETE" });
      setMessage(
        mode === "soft"
          ? `Archived ${pendingDelete.kind === "run" ? "report" : "schedule"} "${pendingDelete.label}".`
          : `Permanently deleted ${pendingDelete.kind === "run" ? "report" : "schedule"} "${pendingDelete.label}".`,
      );
      setPendingDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete item");
    } finally {
      setDeleting(false);
    }
  }

  async function handleSaveTemplate() {
    if (!activeTplId) return;
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/report-templates/${activeTplId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: tplName, html_template: tplHtml }),
      });
      setMessage("Template saved (new version recorded; historical reports remain unchanged).");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save template");
    }
  }

  async function handleDuplicateTemplate(id: string) {
    setError(null);
    const copy = await apiFetch<ReportTemplate>(`/report-templates/${id}/duplicate`, { method: "POST" });
    setActiveTplId(copy.id);
    setTplName(copy.name);
    setTplHtml(copy.html_template);
    setMessage(`Duplicated template as "${copy.name}".`);
    await load();
  }

  async function handlePreviewTemplate() {
    if (!activeTplId || !genClientId) return;
    try {
      const res = await apiFetch<{ html: string }>(
        `/report-templates/${activeTplId}/preview?client_id=${genClientId}&report_type=monthly`,
        { method: "POST" },
      );
      setPreviewTitle(`${tplName} — Live Preview`);
      setPreviewHtml(res.html);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preview failed");
    }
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
            {templates.map((t) => (
              <div
                key={t.id}
                onClick={() => {
                  setActiveTplId(t.id);
                  setTplName(t.name);
                  setTplHtml(t.html_template);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setActiveTplId(t.id);
                    setTplName(t.name);
                    setTplHtml(t.html_template);
                  }
                }}
                className={`vx-card p-3.5 cursor-pointer ${activeTplId === t.id ? "ring-2 ring-[#102B3F]" : ""}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[13px]">{t.name}</span>
                  <span className="text-[11px] font-mono text-slate-500">v{t.version}</span>
                </div>
                <div className="flex items-center justify-between mt-1.5">
                  <span className="text-[11px] text-slate-500">{t.is_default ? "Default Cypraon Template" : "Custom Template"}</span>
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
                </div>
              </div>
            ))}

            <div className="vx-card p-3.5 space-y-2">
              <div className="text-xs font-semibold text-slate-800">Dynamic Field Registry (Click to insert)</div>
              <div className="max-h-64 overflow-y-auto space-y-1">
                {fields.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setTplHtml((prev) => `${prev}\n{{${f.key}}}`)}
                    className="w-full text-left px-2 py-1 rounded hover:bg-[#F1F5F9] text-[11px] flex items-center justify-between gap-2"
                    title={f.description}
                  >
                    <span className="font-medium text-slate-700">{f.label}</span>
                    <code className="font-mono text-[10px] text-[#0F766E]">{`{{${f.key}}}`}</code>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-8 vx-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input value={tplName} onChange={(e) => setTplName(e.target.value)} className="vx-input max-w-sm font-semibold" />
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => void handlePreviewTemplate()} className="vx-btn-secondary">
                  <Eye className="h-3.5 w-3.5" />
                  <span>Live Preview</span>
                </button>
                <button type="button" onClick={() => void handleSaveTemplate()} className="vx-btn-primary">
                  <Save className="h-3.5 w-3.5" />
                  <span>Save Template</span>
                </button>
              </div>
            </div>
            <textarea
              value={tplHtml}
              onChange={(e) => setTplHtml(e.target.value)}
              rows={20}
              className="w-full rounded-md border border-slate-300 p-3 font-mono text-xs text-slate-800 focus:border-[#102B3F] focus:outline-none"
            />
          </div>
        </div>
      )}

      {previewHtml !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xl w-full max-w-5xl h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="font-semibold text-sm text-slate-900">{previewTitle}</h3>
              <button type="button" onClick={() => setPreviewHtml(null)} className="p-1 rounded hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <iframe title="Report Preview" srcDoc={previewHtml} sandbox="" className="flex-1 w-full bg-white" />
          </div>
        </div>
      )}

      <DeleteConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.kind === "run" ? "Delete Generated Report" : "Delete Report Schedule"}
        itemName={pendingDelete?.label}
        description={
          pendingDelete?.kind === "run"
            ? "Choose whether to archive this report (soft delete) or permanently remove it from the database."
            : "Choose whether to deactivate this schedule (soft delete) or permanently remove it."
        }
        supportsSoftDelete
        defaultMode="soft"
        softLabel={pendingDelete?.kind === "run" ? "Soft Delete (Archive Report)" : "Soft Delete (Pause Schedule)"}
        softDescription={
          pendingDelete?.kind === "run"
            ? "Marks the report as archived while retaining its audit history."
            : "Deactivates the schedule without deleting historical configuration."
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
