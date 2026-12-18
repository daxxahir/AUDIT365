"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ExternalLink, FileCheck2, Plus, Server, Users } from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Drawer } from "@/components/Drawer";
import { EmptyState, LoadingState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { StatusBadge } from "@/components/StatusBadge";
import { apiFetch } from "@/services/api";

interface ClientDetail {
  id: string;
  client_code: string;
  company_name: string;
  industry: string | null;
  status: string;
  risk_classification: string;
}

interface ContactItem {
  id: string;
  contact_type: string;
  full_name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  is_primary: boolean;
}

interface AuthItem {
  id: string;
  authorization_type: string;
  title: string;
  authorized_by_name: string;
  permitted_access_level: string;
  status: string;
  document_hash: string;
  approved_at: string | null;
}

interface SystemItem {
  id: string;
  client_id: string;
  name: string;
  system_type: string;
  hosting_model: string;
  status: string;
}

function getContactSortValue(c: ContactItem, key: "contact_type" | "full_name" | "title" | "email" | "phone") {
  return c[key];
}

function getAuthSortValue(
  a: AuthItem,
  key: "title" | "authorization_type" | "authorized_by_name" | "permitted_access_level" | "status",
) {
  return a[key];
}

async function sha256Hex(file: File | null, fallbackText: string): Promise<string> {
  const buf = file ? await file.arrayBuffer() : new TextEncoder().encode(fallbackText);
  const hashBuf = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export default function ClientDetailPage() {
  const params = useParams<{ id: string }>();
  const clientId = params.id;

  const [client, setClient] = useState<ClientDetail | null>(null);
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [auths, setAuths] = useState<AuthItem[]>([]);
  const [systems, setSystems] = useState<SystemItem[]>([]);
  const [tab, setTab] = useState<"contacts" | "authorizations" | "systems">("contacts");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [contactDrawerOpen, setContactDrawerOpen] = useState(false);
  const [authDrawerOpen, setAuthDrawerOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<AuthItem | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { sort: contactSort, toggleSort: toggleContactSort, sortedItems: sortedContacts } = useTableSort(contacts, getContactSortValue);
  const { sort: authSort, toggleSort: toggleAuthSort, sortedItems: sortedAuths } = useTableSort(auths, getAuthSortValue);

  // Contact form
  const [contactType, setContactType] = useState("technical");
  const [fullName, setFullName] = useState("");
  const [contactTitle, setContactTitle] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");

  // Authorization form
  const [authType, setAuthType] = useState("Monitoring Authorization");
  const [authTitle, setAuthTitle] = useState("");
  const [authByName, setAuthByName] = useState("");
  const [accessLevel, setAccessLevel] = useState("read_only");
  const [authFile, setAuthFile] = useState<File | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [c, cts, aus, syss] = await Promise.all([
        apiFetch<ClientDetail>(`/clients/${clientId}`),
        apiFetch<ContactItem[]>(`/clients/${clientId}/contacts`),
        apiFetch<AuthItem[]>(`/clients/${clientId}/authorizations`),
        apiFetch<SystemItem[]>("/systems").catch(() => [] as SystemItem[]),
      ]);
      setClient(c);
      setContacts(cts);
      setAuths(aus);
      setSystems(syss.filter((s) => s.client_id === clientId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load client details");
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAddContact(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/clients/${clientId}/contacts`, {
        method: "POST",
        body: JSON.stringify({
          contact_type: contactType,
          full_name: fullName.trim(),
          title: contactTitle.trim() || null,
          email: contactEmail.trim() || null,
          phone: contactPhone.trim() || null,
          is_primary: contacts.length === 0,
        }),
      });
      setFullName("");
      setContactTitle("");
      setContactEmail("");
      setContactPhone("");
      setContactDrawerOpen(false);
      setMessage("Contact added.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add contact");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUploadAuth(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const docHash = await sha256Hex(authFile, `${clientId}:${authTitle}:${Date.now()}`);
      const storageRef = `s3://veridox-evidence/authorizations/${clientId}/${authFile ? authFile.name : "authorization.pdf"}`;
      await apiFetch(`/clients/${clientId}/authorizations`, {
        method: "POST",
        body: JSON.stringify({
          authorization_type: authType,
          title: authTitle.trim(),
          authorized_by_name: authByName.trim(),
          permitted_access_level: accessLevel,
          document_hash: docHash,
          storage_ref: storageRef,
        }),
      });
      setAuthTitle("");
      setAuthByName("");
      setAuthFile(null);
      setAuthDrawerOpen(false);
      setMessage("Authorization uploaded.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload authorization");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApproveAuth(authId: string) {
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/clients/${clientId}/authorizations/${authId}/approve`, { method: "POST" });
      setMessage("Authorization approved.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to approve authorization");
    }
  }

  async function confirmRevokeAuth() {
    if (!revokeTarget) return;
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/clients/${clientId}/authorizations/${revokeTarget.id}/revoke`, { method: "POST" });
      setMessage("Authorization revoked.");
      setRevokeTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke authorization");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Link href="/clients" className="inline-flex items-center gap-1 text-xs font-medium text-[#102B3F] hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Clients</span>
        </Link>
      </div>

      <PageHeader
        title={client ? `${client.company_name} (${client.client_code})` : "Client Workspace"}
        subtitle={client ? `${client.industry || "Enterprise Client"} · Status: ${client.status} · Risk: ${client.risk_classification}` : undefined}
        actions={
          <>
            <button type="button" onClick={() => setContactDrawerOpen(true)} className="vx-btn-secondary">
              <Plus className="h-3.5 w-3.5" />
              <span>Add Contact</span>
            </button>
            <button type="button" onClick={() => setAuthDrawerOpen(true)} className="vx-btn-primary">
              <Plus className="h-3.5 w-3.5" />
              <span>Upload Authorization</span>
            </button>
          </>
        }
      />

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}

      <div className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] pb-2">
        {[
          { key: "contacts" as const, label: `Contacts (${contacts.length})`, icon: Users },
          { key: "authorizations" as const, label: `Authorizations (${auths.length})`, icon: FileCheck2 },
          { key: "systems" as const, label: `Connected Systems (${systems.length})`, icon: Server },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                active ? "bg-[#102B3F] text-white" : "text-slate-600 hover:bg-[#F1F5F9]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <LoadingState label="Loading client workspace..." />
      ) : tab === "contacts" ? (
        sortedContacts.length === 0 ? (
          <EmptyState
            title="No contacts recorded"
            description="Add a technical, security, or primary client contact."
            action={
              <button type="button" onClick={() => setContactDrawerOpen(true)} className="vx-btn-primary">
                <Plus className="h-3.5 w-3.5" />
                <span>Add Contact</span>
              </button>
            }
          />
        ) : (
          <div className="vx-table-wrap">
            <table className="w-full text-[13px] text-left">
              <thead className="vx-thead">
                <tr>
                  <SortableTh label="Type" sortKey="contact_type" sort={contactSort} onSort={toggleContactSort} />
                  <SortableTh label="Name" sortKey="full_name" sort={contactSort} onSort={toggleContactSort} />
                  <SortableTh label="Title" sortKey="title" sort={contactSort} onSort={toggleContactSort} />
                  <SortableTh label="Email" sortKey="email" sort={contactSort} onSort={toggleContactSort} />
                  <SortableTh label="Phone" sortKey="phone" sort={contactSort} onSort={toggleContactSort} />
                </tr>
              </thead>
              <tbody>
                {sortedContacts.map((ct) => (
                  <tr key={ct.id} className="vx-tr">
                    <td className="px-3.5 py-2.5 capitalize">{ct.contact_type}</td>
                    <td className="px-3.5 py-2.5 font-medium">{ct.full_name}</td>
                    <td className="px-3.5 py-2.5">{ct.title || "—"}</td>
                    <td className="px-3.5 py-2.5">{ct.email || "—"}</td>
                    <td className="px-3.5 py-2.5">{ct.phone || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : tab === "authorizations" ? (
        sortedAuths.length === 0 ? (
          <EmptyState
            title="No authorizations uploaded"
            description="Upload a signed monitoring or security assessment authorization."
            action={
              <button type="button" onClick={() => setAuthDrawerOpen(true)} className="vx-btn-primary">
                <Plus className="h-3.5 w-3.5" />
                <span>Upload Authorization</span>
              </button>
            }
          />
        ) : (
          <div className="vx-table-wrap">
            <table className="w-full text-[13px] text-left">
              <thead className="vx-thead">
                <tr>
                  <SortableTh label="Title" sortKey="title" sort={authSort} onSort={toggleAuthSort} />
                  <SortableTh label="Type" sortKey="authorization_type" sort={authSort} onSort={toggleAuthSort} />
                  <SortableTh label="Authorized By" sortKey="authorized_by_name" sort={authSort} onSort={toggleAuthSort} />
                  <SortableTh label="Access Level" sortKey="permitted_access_level" sort={authSort} onSort={toggleAuthSort} />
                  <SortableTh label="Status" sortKey="status" sort={authSort} onSort={toggleAuthSort} />
                  <th className="px-3.5 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {sortedAuths.map((a) => (
                  <tr key={a.id} className="vx-tr">
                    <td className="px-3.5 py-2.5 font-medium">{a.title}</td>
                    <td className="px-3.5 py-2.5">{a.authorization_type}</td>
                    <td className="px-3.5 py-2.5">{a.authorized_by_name}</td>
                    <td className="px-3.5 py-2.5 capitalize">{a.permitted_access_level.replace(/_/g, " ")}</td>
                    <td className="px-3.5 py-2.5"><StatusBadge value={a.status} /></td>
                    <td className="px-3.5 py-2.5 text-right space-x-1.5">
                      {a.status !== "approved" && (
                        <button type="button" onClick={() => void handleApproveAuth(a.id)} className="vx-btn-success-solid">
                          Approve
                        </button>
                      )}
                      {a.status !== "revoked" && (
                        <button type="button" onClick={() => setRevokeTarget(a)} className="vx-btn-danger-outline">
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : systems.length === 0 ? (
        <EmptyState
          title="No connected systems for this client"
          description="Connect an ERP, CRM, or database under Connected Systems."
          action={<Link href="/systems" className="vx-btn-primary">Go to Connected Systems</Link>}
        />
      ) : (
        <div className="vx-table-wrap">
          <table className="w-full text-[13px] text-left">
            <thead className="vx-thead">
              <tr>
                <th className="px-3.5 py-2.5">System</th>
                <th className="px-3.5 py-2.5">Type</th>
                <th className="px-3.5 py-2.5">Hosting</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5 text-right">Audit</th>
              </tr>
            </thead>
            <tbody>
              {systems.map((s) => (
                <tr key={s.id} className="vx-tr">
                  <td className="px-3.5 py-2.5 font-medium">{s.name}</td>
                  <td className="px-3.5 py-2.5 uppercase text-xs">{s.system_type}</td>
                  <td className="px-3.5 py-2.5 capitalize">{s.hosting_model.replace(/_/g, " ")}</td>
                  <td className="px-3.5 py-2.5"><StatusBadge value={s.status} /></td>
                  <td className="px-3.5 py-2.5 text-right">
                    <Link href={`/systems/${s.id}`} className="vx-btn-accent-outline inline-flex items-center gap-1">
                      <span>Open Audit</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Drawer
        open={contactDrawerOpen}
        onClose={() => !submitting && setContactDrawerOpen(false)}
        title="Add Client Contact"
        subtitle={client ? client.company_name : undefined}
        footer={
          <>
            <button type="button" onClick={() => setContactDrawerOpen(false)} disabled={submitting} className="vx-btn-secondary">Cancel</button>
            <button type="submit" form="add-contact-form" disabled={submitting} className="vx-btn-primary">
              {submitting ? "Saving..." : "Save Contact"}
            </button>
          </>
        }
      >
        <form id="add-contact-form" onSubmit={handleAddContact} className="space-y-4">
          <div>
            <label htmlFor="ct-type" className="block text-xs font-medium text-slate-700 mb-1">Contact Type</label>
            <select id="ct-type" value={contactType} onChange={(e) => setContactType(e.target.value)} className="vx-input">
              <option value="primary">Primary</option>
              <option value="technical">Technical</option>
              <option value="it_admin">IT Admin</option>
              <option value="security">Security</option>
              <option value="management">Management</option>
            </select>
          </div>
          <div>
            <label htmlFor="ct-name" className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
            <input id="ct-name" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="vx-input" />
          </div>
          <div>
            <label htmlFor="ct-title" className="block text-xs font-medium text-slate-700 mb-1">Title</label>
            <input id="ct-title" placeholder="e.g. CISO" value={contactTitle} onChange={(e) => setContactTitle(e.target.value)} className="vx-input" />
          </div>
          <div>
            <label htmlFor="ct-email" className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input id="ct-email" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className="vx-input" />
          </div>
          <div>
            <label htmlFor="ct-phone" className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
            <input id="ct-phone" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} className="vx-input" />
          </div>
        </form>
      </Drawer>

      <Drawer
        open={authDrawerOpen}
        onClose={() => !submitting && setAuthDrawerOpen(false)}
        title="Upload Authorization"
        subtitle={client ? client.company_name : undefined}
        footer={
          <>
            <button type="button" onClick={() => setAuthDrawerOpen(false)} disabled={submitting} className="vx-btn-secondary">Cancel</button>
            <button type="submit" form="add-auth-form" disabled={submitting} className="vx-btn-primary">
              {submitting ? "Uploading..." : "Upload Authorization"}
            </button>
          </>
        }
      >
        <form id="add-auth-form" onSubmit={handleUploadAuth} className="space-y-4">
          <div>
            <label htmlFor="au-type" className="block text-xs font-medium text-slate-700 mb-1">Authorization Type</label>
            <input id="au-type" required value={authType} onChange={(e) => setAuthType(e.target.value)} className="vx-input" />
          </div>
          <div>
            <label htmlFor="au-title" className="block text-xs font-medium text-slate-700 mb-1">Document Title *</label>
            <input id="au-title" required placeholder="e.g. FY26 Audit Authorization" value={authTitle} onChange={(e) => setAuthTitle(e.target.value)} className="vx-input" />
          </div>
          <div>
            <label htmlFor="au-by" className="block text-xs font-medium text-slate-700 mb-1">Authorized By *</label>
            <input id="au-by" required placeholder="Signatory Name" value={authByName} onChange={(e) => setAuthByName(e.target.value)} className="vx-input" />
          </div>
          <div>
            <label htmlFor="au-level" className="block text-xs font-medium text-slate-700 mb-1">Access Level</label>
            <select id="au-level" value={accessLevel} onChange={(e) => setAccessLevel(e.target.value)} className="vx-input">
              <option value="read_only">Read Only</option>
              <option value="elevated_read">Elevated Read</option>
              <option value="administrator">Administrator</option>
            </select>
          </div>
          <div>
            <label htmlFor="au-file" className="block text-xs font-medium text-slate-700 mb-1">Signed Document (optional)</label>
            <input id="au-file" type="file" onChange={(e) => setAuthFile(e.target.files?.[0] ?? null)} className="vx-input text-xs" />
          </div>
        </form>
      </Drawer>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke Authorization"
        description={revokeTarget ? `Revoke "${revokeTarget.title}"?` : ""}
        confirmLabel="Revoke"
        busy={submitting}
        onConfirm={() => void confirmRevokeAuth()}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
