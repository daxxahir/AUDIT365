"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { apiFetch } from "@/services/api";

function getContactSortValue(
  c: ContactItem,
  key: "contact_type" | "full_name" | "title" | "email" | "phone",
) {
  return c[key];
}

function getAuthSortValue(
  a: AuthItem,
  key: "title" | "authorization_type" | "authorized_by_name" | "permitted_access_level" | "status",
) {
  return a[key];
}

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
  const [tab, setTab] = useState<"contacts" | "authorizations">("contacts");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const {
    sort: contactSort,
    toggleSort: toggleContactSort,
    sortedItems: sortedContacts,
  } = useTableSort(contacts, getContactSortValue);
  const {
    sort: authSort,
    toggleSort: toggleAuthSort,
    sortedItems: sortedAuths,
  } = useTableSort(auths, getAuthSortValue);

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
    setError(null);
    try {
      const [c, cts, aus] = await Promise.all([
        apiFetch<ClientDetail>(`/clients/${clientId}`),
        apiFetch<ContactItem[]>(`/clients/${clientId}/contacts`),
        apiFetch<AuthItem[]>(`/clients/${clientId}/authorizations`),
      ]);
      setClient(c);
      setContacts(cts);
      setAuths(aus);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load client details");
    }
  }, [clientId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAddContact(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/clients/${clientId}/contacts`, {
        method: "POST",
        body: JSON.stringify({
          contact_type: contactType,
          full_name: fullName,
          title: contactTitle || null,
          email: contactEmail || null,
          phone: contactPhone || null,
        }),
      });
      setFullName("");
      setContactTitle("");
      setContactEmail("");
      setContactPhone("");
      setMessage("Contact added.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add contact");
    }
  }

  async function handleUploadAuth(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const docHash = await sha256Hex(authFile, `${clientId}:${authTitle}:${Date.now()}`);
      const storageRef = `s3://audit360-evidence/authorizations/${clientId}/${authFile ? authFile.name : "authorization.pdf"}`;
      await apiFetch(`/clients/${clientId}/authorizations`, {
        method: "POST",
        body: JSON.stringify({
          authorization_type: authType,
          title: authTitle,
          authorized_by_name: authByName,
          permitted_access_level: accessLevel,
          document_hash: docHash,
          storage_ref: storageRef,
        }),
      });
      setAuthTitle("");
      setAuthByName("");
      setAuthFile(null);
      setMessage("Authorization uploaded (status: uploaded — click Approve to authorize engagements).");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload authorization");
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

  async function handleRevokeAuth(authId: string) {
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/clients/${clientId}/authorizations/${authId}/revoke`, { method: "POST" });
      setMessage("Authorization revoked.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke authorization");
    }
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/clients" className="text-xs text-indigo-400 hover:underline">
            &larr; Back to Clients
          </Link>
          <h1 className="text-2xl font-bold mt-1">{client ? `${client.company_name} (${client.client_code})` : "Client Details"}</h1>
        </div>
        {client && (
          <div className="text-xs rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-1.5">
            Status: <span className="font-semibold capitalize">{client.status}</span> | Risk:{" "}
            <span className="font-semibold capitalize">{client.risk_classification}</span>
          </div>
        )}
      </div>

      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-sm text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="flex gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setTab("contacts")}
          className={`rounded-lg px-3.5 py-1.5 text-sm font-medium ${tab === "contacts" ? "bg-indigo-600 text-white" : "hover:bg-slate-100 dark:hover:bg-slate-800"}`}
        >
          Contacts ({contacts.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("authorizations")}
          className={`rounded-lg px-3.5 py-1.5 text-sm font-medium ${tab === "authorizations" ? "bg-indigo-600 text-white" : "hover:bg-slate-100 dark:hover:bg-slate-800"}`}
        >
          Authorizations ({auths.length})
        </button>
      </div>

      {tab === "contacts" && (
        <div className="space-y-4">
          <form onSubmit={handleAddContact} className="grid gap-3 sm:grid-cols-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <select value={contactType} onChange={(e) => setContactType(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm">
              <option value="primary">Primary</option>
              <option value="technical">Technical</option>
              <option value="it_admin">IT Admin</option>
              <option value="security">Security</option>
              <option value="finance">Finance</option>
              <option value="management">Management</option>
            </select>
            <input required placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
            <input placeholder="Title / Role" value={contactTitle} onChange={(e) => setContactTitle(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
            <input type="email" placeholder="Email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
            <input placeholder="Phone" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
            <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500">
              Add Contact
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
                <tr>
                  <SortableTh label="Type" sortKey="contact_type" sort={contactSort} onSort={toggleContactSort} />
                  <SortableTh label="Name" sortKey="full_name" sort={contactSort} onSort={toggleContactSort} />
                  <SortableTh label="Title" sortKey="title" sort={contactSort} onSort={toggleContactSort} />
                  <SortableTh label="Email" sortKey="email" sort={contactSort} onSort={toggleContactSort} />
                  <SortableTh label="Phone" sortKey="phone" sort={contactSort} onSort={toggleContactSort} />
                </tr>
              </thead>
              <tbody>
                {sortedContacts.map((c) => (
                  <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="px-4 py-3 capitalize">{c.contact_type}</td>
                    <td className="px-4 py-3 font-medium">{c.full_name}</td>
                    <td className="px-4 py-3">{c.title || "-"}</td>
                    <td className="px-4 py-3">{c.email || "-"}</td>
                    <td className="px-4 py-3">{c.phone || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "authorizations" && (
        <div className="space-y-4">
          <form onSubmit={handleUploadAuth} className="grid gap-3 sm:grid-cols-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <select value={authType} onChange={(e) => setAuthType(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm">
              <option>Audit Agreement</option>
              <option>NDA</option>
              <option>Monitoring Authorization</option>
              <option>Database Access Authorization</option>
              <option>Administrator Access Authorization</option>
              <option>Agent Installation Authorization</option>
              <option>Data Processing Agreement</option>
            </select>
            <input required placeholder="Authorization Title" value={authTitle} onChange={(e) => setAuthTitle(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
            <input required placeholder="Authorized By (Client Signatory)" value={authByName} onChange={(e) => setAuthByName(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
            <select value={accessLevel} onChange={(e) => setAccessLevel(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm">
              <option value="read_only">Read Only</option>
              <option value="elevated_read">Elevated Read</option>
              <option value="administrator">Administrator</option>
            </select>
            <input
              type="file"
              onChange={(e) => setAuthFile(e.target.files?.[0] || null)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm"
            />
            <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500">
              Upload Authorization
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
                <tr>
                  <SortableTh label="Title" sortKey="title" sort={authSort} onSort={toggleAuthSort} />
                  <SortableTh label="Type" sortKey="authorization_type" sort={authSort} onSort={toggleAuthSort} />
                  <SortableTh label="Signatory" sortKey="authorized_by_name" sort={authSort} onSort={toggleAuthSort} />
                  <SortableTh label="Access" sortKey="permitted_access_level" sort={authSort} onSort={toggleAuthSort} />
                  <SortableTh label="Status" sortKey="status" sort={authSort} onSort={toggleAuthSort} />
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedAuths.map((a) => (
                  <tr key={a.id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="px-4 py-3 font-medium">{a.title}</td>
                    <td className="px-4 py-3">{a.authorization_type}</td>
                    <td className="px-4 py-3">{a.authorized_by_name}</td>
                    <td className="px-4 py-3 capitalize">{a.permitted_access_level.replace("_", " ")}</td>
                    <td className="px-4 py-3 capitalize">{a.status}</td>
                    <td className="px-4 py-3 flex gap-2">
                      {a.status === "uploaded" && (
                        <button
                          type="button"
                          onClick={() => void handleApproveAuth(a.id)}
                          className="rounded bg-emerald-600 px-2.5 py-1 text-xs text-white hover:bg-emerald-500"
                        >
                          Approve
                        </button>
                      )}
                      {a.status !== "revoked" && (
                        <button
                          type="button"
                          onClick={() => void handleRevokeAuth(a.id)}
                          className="rounded border border-red-400 px-2.5 py-1 text-xs text-red-400 hover:bg-red-500/10"
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
