"""Small dependency-free HTTP service for the AUDIT360 foundation."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

DB_PATH = Path(os.environ.get("AUDIT360_DB", "audit360.sqlite3"))
TOKEN = os.environ.get("AUDIT360_TOKEN", "")
LOCK = threading.Lock()
SENSITIVE = {"password", "secret", "token", "authorization", "api_key", "access_token", "refresh_token"}


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def clean(value):
    if isinstance(value, dict):
        return {k: ("[REDACTED]" if k.lower() in SENSITIVE else clean(v)) for k, v in value.items()}
    if isinstance(value, list):
        return [clean(v) for v in value]
    return value


def connect():
    db = sqlite3.connect(DB_PATH, timeout=20)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA foreign_keys=ON")
    return db


def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with connect() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS systems(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
          application TEXT NOT NULL, connector_type TEXT NOT NULL, company TEXT, created_at TEXT NOT NULL,
          UNIQUE(tenant_id,name));
        CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, system_id TEXT NOT NULL,
          occurred_at TEXT NOT NULL, received_at TEXT NOT NULL, category TEXT, action TEXT, actor TEXT,
          document_type TEXT, document_id TEXT, transaction_id TEXT, correlation_id TEXT,
          source_event_id TEXT, payload TEXT NOT NULL, previous_hash TEXT NOT NULL, event_hash TEXT NOT NULL,
          sequence INTEGER NOT NULL, UNIQUE(system_id,source_event_id), FOREIGN KEY(system_id) REFERENCES systems(id));
        CREATE INDEX IF NOT EXISTS events_tenant_time ON events(tenant_id,occurred_at DESC);
        CREATE INDEX IF NOT EXISTS events_document ON events(tenant_id,document_id);
        CREATE TABLE IF NOT EXISTS field_changes(id TEXT PRIMARY KEY, event_id TEXT NOT NULL, field_name TEXT NOT NULL,
          field_label TEXT, field_type TEXT, old_value TEXT, new_value TEXT, row_key TEXT,
          FOREIGN KEY(event_id) REFERENCES events(id));
        CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, system_id TEXT NOT NULL,
          scan_id TEXT, created_at TEXT NOT NULL, coverage TEXT NOT NULL, FOREIGN KEY(system_id) REFERENCES systems(id));
        CREATE TABLE IF NOT EXISTS components(id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL, component_key TEXT NOT NULL,
          component_type TEXT, name TEXT, enabled INTEGER, content TEXT NOT NULL, content_hash TEXT NOT NULL,
          UNIQUE(snapshot_id,component_key), FOREIGN KEY(snapshot_id) REFERENCES snapshots(id));
        CREATE TABLE IF NOT EXISTS inventory_diffs(id TEXT PRIMARY KEY, system_id TEXT NOT NULL, from_snapshot TEXT,
          to_snapshot TEXT NOT NULL, component_key TEXT NOT NULL, change_type TEXT NOT NULL, before_json TEXT,
          after_json TEXT, detected_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS health(id TEXT PRIMARY KEY, system_id TEXT NOT NULL, observed_at TEXT NOT NULL,
          state TEXT NOT NULL, coverage TEXT NOT NULL, details TEXT NOT NULL);
        """)


def canonical(obj) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def record_event(db, tenant, system_id, item):
    source_id = str(item.get("event_id") or uuid.uuid4())
    old = db.execute("SELECT id FROM events WHERE system_id=? AND source_event_id=?", (system_id, source_id)).fetchone()
    if old:
        return old["id"], False
    tail = db.execute("SELECT event_hash,sequence FROM events WHERE system_id=? ORDER BY sequence DESC LIMIT 1", (system_id,)).fetchone()
    prev, seq = (tail["event_hash"], tail["sequence"] + 1) if tail else ("0" * 64, 1)
    payload = clean(item)
    eid, received = str(uuid.uuid4()), now()
    hashed = {"id": eid, "tenant_id": tenant, "system_id": system_id, "sequence": seq,
              "previous_hash": prev, "received_at": received, "payload": payload}
    digest = hashlib.sha256(canonical(hashed).encode()).hexdigest()
    db.execute("""INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
      (eid, tenant, system_id, item.get("timestamp", received), received, item.get("category"),
       item.get("action"), item.get("user_name") or item.get("user_id"), item.get("document_type"),
       item.get("document_id"), item.get("transaction_id"), item.get("correlation_id"), source_id,
       canonical(payload), prev, digest, seq))
    changes = item.get("field_changes", [])
    if not changes and item.get("field_name"):
        changes = [{"field_name": item["field_name"], "old_value": item.get("old_value"), "new_value": item.get("new_value")}]
    for c in changes:
        safe = clean(c)
        db.execute("INSERT INTO field_changes VALUES(?,?,?,?,?,?,?,?)", (
            str(uuid.uuid4()), eid, safe.get("field_name", ""), safe.get("field_label"), safe.get("field_type"),
            canonical(safe.get("old_value")), canonical(safe.get("new_value")), safe.get("row_key")))
    return eid, True


def event_json(row, db):
    out = dict(row)
    out["payload"] = json.loads(out["payload"])
    out["field_changes"] = [dict(r) for r in db.execute("SELECT * FROM field_changes WHERE event_id=?", (out["id"],))]
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = "AUDIT360/0.1"

    def log_message(self, fmt, *args):
        print(f"{self.log_date_time_string()} {self.address_string()} {fmt % args}")

    def send_json(self, status, obj):
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status); self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)

    def body(self):
        n = int(self.headers.get("Content-Length", "0"))
        if n > 5_000_000: raise ValueError("request body exceeds 5 MB")
        return json.loads(self.rfile.read(n) or b"{}")

    def authorized(self):
        if not TOKEN: return True
        supplied = self.headers.get("Authorization", "").removeprefix("Bearer ")
        return hmac.compare_digest(supplied, TOKEN)

    def do_GET(self):
        if not self.authorized(): return self.send_json(401, {"error":"unauthorized"})
        u = urlparse(self.path); path = u.path; q = parse_qs(u.query)
        if path == "/":
            data=(Path(__file__).with_name("dashboard.html")).read_bytes()
            self.send_response(200);self.send_header("Content-Type","text/html; charset=utf-8");self.send_header("Content-Length",str(len(data)));self.end_headers();self.wfile.write(data);return
        with connect() as db:
            if path == "/api/v1/openapi.json":
                return self.send_json(200, {"openapi":"3.1.0","info":{"title":"AUDIT360 API","version":"0.1.0"},"paths":{"/api/v1/systems":{"post":{}},"/api/v1/ingest/events":{"post":{}},"/api/v1/events":{"get":{}},"/api/v1/integrity/verify":{"get":{}}}})
            if path == "/api/v1/systems": return self.send_json(200, {"systems":[dict(r) for r in db.execute("SELECT * FROM systems ORDER BY created_at DESC")]})
            if path == "/api/v1/events":
                where, args = ["tenant_id=?"], [q.get("tenant_id", ["default"])[0]]
                for param, col in (("system_id","system_id"),("category","category"),("action","action"),("user","actor"),("document_id","document_id")):
                    if q.get(param): where.append(f"{col}=?"); args.append(q[param][0])
                rows = db.execute("SELECT * FROM events WHERE " + " AND ".join(where) + " ORDER BY occurred_at DESC LIMIT ?", (*args, min(int(q.get("limit",[100])[0]),500))).fetchall()
                return self.send_json(200, {"events":[event_json(r,db) for r in rows],"count":len(rows)})
            if path == "/api/v1/dashboard/summary":
                tenant=q.get("tenant_id",["default"])[0]
                return self.send_json(200, {"systems":db.execute("SELECT count(*) FROM systems WHERE tenant_id=?",(tenant,)).fetchone()[0],"events":db.execute("SELECT count(*) FROM events WHERE tenant_id=?",(tenant,)).fetchone()[0],"field_changes":db.execute("SELECT count(*) FROM field_changes f JOIN events e ON f.event_id=e.id WHERE e.tenant_id=?",(tenant,)).fetchone()[0],"recent":[event_json(r,db) for r in db.execute("SELECT * FROM events WHERE tenant_id=? ORDER BY occurred_at DESC LIMIT 10",(tenant,))]})
            if path == "/api/v1/integrity/verify": return self.send_json(200, verify(db, q.get("tenant_id",["default"])[0]))
            if path.startswith("/api/v1/systems/") and path.endswith("/inventory"):
                sid=path.split("/")[4]; snaps=db.execute("SELECT * FROM snapshots WHERE system_id=? ORDER BY created_at DESC",(sid,)).fetchall()
                result=[]
                for s in snaps:
                    result.append({"snapshot":dict(s),"components":[dict(c) for c in db.execute("SELECT * FROM components WHERE snapshot_id=?",(s["id"],))]})
                return self.send_json(200,{"snapshots":result})
            return self.send_json(404,{"error":"not found"})

    def do_POST(self):
        if not self.authorized(): return self.send_json(401,{"error":"unauthorized"})
        try: data=self.body()
        except Exception as e: return self.send_json(400,{"error":str(e)})
        path=urlparse(self.path).path
        try:
            with LOCK, connect() as db:
                if path == "/api/v1/systems":
                    sid=str(uuid.uuid4()); tenant=data.get("tenant_id","default")
                    db.execute("INSERT INTO systems VALUES(?,?,?,?,?,?,?)",(sid,tenant,data["name"],data.get("application","unknown"),data.get("connector_type","generic"),data.get("company"),now()))
                    return self.send_json(201,{"id":sid,"tenant_id":tenant,"status":"registered"})
                if path == "/api/v1/ingest/events":
                    sid=data["system_id"]; sys=db.execute("SELECT tenant_id FROM systems WHERE id=?",(sid,)).fetchone()
                    if not sys:return self.send_json(404,{"error":"unknown system"})
                    result=[record_event(db,sys["tenant_id"],sid,e) for e in data.get("events",[])]
                    return self.send_json(202,{"accepted":sum(x[1] for x in result),"duplicates":sum(not x[1] for x in result),"event_ids":[x[0] for x in result]})
                if path.startswith("/api/v1/ingest/systems/") and path.endswith("/health"):
                    sid=path.split("/")[5]
                    db.execute("INSERT INTO health VALUES(?,?,?,?,?,?)",(str(uuid.uuid4()),sid,now(),data.get("state","healthy"),canonical(clean(data.get("coverage",{}))),canonical(clean(data))))
                    return self.send_json(202,{"recorded":True})
                if path.startswith("/api/v1/ingest/systems/") and path.endswith("/snapshots"):
                    sid=path.split("/")[5]; sys=db.execute("SELECT tenant_id FROM systems WHERE id=?",(sid,)).fetchone()
                    if not sys:return self.send_json(404,{"error":"unknown system"})
                    previous=db.execute("SELECT id FROM snapshots WHERE system_id=? ORDER BY created_at DESC LIMIT 1",(sid,)).fetchone()
                    snap=str(uuid.uuid4()); ts=now(); comps=data.get("components",[])
                    db.execute("INSERT INTO snapshots VALUES(?,?,?,?,?,?)",(snap,sys["tenant_id"],sid,data.get("scan_id"),ts,canonical(clean(data.get("coverage",{})))))
                    current={}
                    for c in comps:
                        content=clean(c); key=c["key"]; digest=hashlib.sha256(canonical(content).encode()).hexdigest(); current[key]=content
                        db.execute("INSERT INTO components VALUES(?,?,?,?,?,?,?,?)",(str(uuid.uuid4()),snap,key,c.get("type"),c.get("name"),int(c.get("enabled",True)),canonical(content),digest))
                    old={}
                    if previous:
                        old={r["component_key"]:json.loads(r["content"]) for r in db.execute("SELECT * FROM components WHERE snapshot_id=?",(previous["id"],))}
                    for k in old.keys()|current.keys():
                        before,after=old.get(k),current.get(k)
                        kind="added" if before is None else "deleted" if after is None else "modified" if canonical(before)!=canonical(after) else None
                        if kind: db.execute("INSERT INTO inventory_diffs VALUES(?,?,?,?,?,?,?,?,?)",(str(uuid.uuid4()),sid,previous["id"] if previous else None,snap,k,kind,canonical(before) if before is not None else None,canonical(after) if after is not None else None,ts))
                    return self.send_json(201,{"snapshot_id":snap,"components":len(comps),"changes":db.execute("SELECT count(*) FROM inventory_diffs WHERE to_snapshot=?",(snap,)).fetchone()[0]})
            return self.send_json(404,{"error":"not found"})
        except KeyError as e: return self.send_json(400,{"error":f"missing required field {e}"})
        except sqlite3.IntegrityError as e: return self.send_json(409,{"error":str(e)})


def verify(db, tenant):
    rows=db.execute("SELECT * FROM events WHERE tenant_id=? ORDER BY system_id,sequence",(tenant,)).fetchall(); prev={}; seq={}; checked=0
    for r in rows:
        expected_prev=prev.get(r["system_id"],"0"*64); expected_seq=seq.get(r["system_id"],0)+1
        payload=json.loads(r["payload"])
        canonical_event={"id":r["id"],"tenant_id":r["tenant_id"],"system_id":r["system_id"],"sequence":r["sequence"],"previous_hash":r["previous_hash"],"received_at":r["received_at"],"payload":payload}
        digest=hashlib.sha256(canonical(canonical_event).encode()).hexdigest()
        if r["previous_hash"]!=expected_prev or r["sequence"]!=expected_seq or r["event_hash"]!=digest:
            return {"valid":False,"checked":checked,"invalid_event_id":r["id"],"system_id":r["system_id"]}
        prev[r["system_id"]]=r["event_hash"];seq[r["system_id"]]=r["sequence"];checked+=1
    return {"valid":True,"checked":checked,"systems":len(prev),"checked_at":now()}


def main():
    init_db()
    print("AUDIT360 listening on http://127.0.0.1:8000")
    ThreadingHTTPServer(("127.0.0.1",8000),Handler).serve_forever()
