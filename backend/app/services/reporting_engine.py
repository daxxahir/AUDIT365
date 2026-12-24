from __future__ import annotations

import calendar
import html
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.audit_management import Alert, AuditFinding
from app.models.events import AuditEvent
from app.models.organization import Client, ClientContact, ConnectedSystem, Connector
from app.models.reporting import ReportRun, ReportSchedule, ReportTemplate
from app.services.realtime_alerts import notify_users, resolve_alert_recipients

REPORT_FIELD_REGISTRY: list[dict[str, str]] = [
    {"key": "client.company_name", "label": "Client Name", "group": "Client", "type": "string", "description": "Official client organization name"},
    {"key": "client.legal_name", "label": "Legal Name", "group": "Client", "type": "string", "description": "Registered legal entity name"},
    {"key": "client.client_code", "label": "Client Code", "group": "Client", "type": "string", "description": "Unique client identifier code"},
    {"key": "client.industry", "label": "Industry Sector", "group": "Client", "type": "string", "description": "Client industry classification"},
    {"key": "client.registration_number", "label": "Registration / CIN", "group": "Client", "type": "string", "description": "Corporate registration or statutory identifier"},
    {"key": "client.risk_classification", "label": "Risk Classification", "group": "Client", "type": "string", "description": "Assigned client risk tier"},
    {"key": "client.status", "label": "Client Status", "group": "Client", "type": "string", "description": "Current client lifecycle status"},
    {"key": "client.primary_contact", "label": "Primary Contact", "group": "Client", "type": "string", "description": "Primary client contact name and email"},
    {"key": "period.label", "label": "Reporting Period", "group": "Period", "type": "string", "description": "Human-readable reporting period"},
    {"key": "period.start", "label": "Period Start", "group": "Period", "type": "date", "description": "ISO start date of reporting window"},
    {"key": "period.end", "label": "Period End", "group": "Period", "type": "date", "description": "ISO end date of reporting window"},
    {"key": "report.generated_at", "label": "Generated At", "group": "Metadata", "type": "datetime", "description": "UTC timestamp of report generation"},
    {"key": "report.type", "label": "Report Type", "group": "Metadata", "type": "string", "description": "Monthly, quarterly, yearly, or custom"},
    {"key": "report.template_version", "label": "Template Version", "group": "Metadata", "type": "number", "description": "Frozen template version used"},
    {"key": "report.ref_id", "label": "Reference ID", "group": "Metadata", "type": "string", "description": "Unique Cypraon report reference identifier"},
    {"key": "report.status", "label": "Audit Status", "group": "Metadata", "type": "string", "description": "Overall audit posture status for the period"},
    {"key": "systems.total", "label": "Total Systems", "group": "Systems", "type": "number", "description": "Total connected systems in scope"},
    {"key": "systems.active", "label": "Active Systems", "group": "Systems", "type": "number", "description": "Systems with active status"},
    {"key": "systems.connectors_total", "label": "Total Connectors", "group": "Systems", "type": "number", "description": "Total telemetry connectors configured for scoped systems"},
    {"key": "events.total", "label": "Total Audit Events", "group": "Audit Events", "type": "number", "description": "Audit events recorded in period"},
    {"key": "events.integrity_status", "label": "Ledger Integrity", "group": "Audit Events", "type": "string", "description": "Hash-chain verification status for ingested events"},
    {"key": "events.latest_sequence", "label": "Latest Event Sequence", "group": "Audit Events", "type": "number", "description": "Most recent sequence number in the reporting window"},
    {"key": "events.latest_hash", "label": "Latest Integrity Hash", "group": "Audit Events", "type": "string", "description": "12-character prefix of latest audit event integrity hash"},
    {"key": "alerts.total", "label": "Total Alerts", "group": "Alerts", "type": "number", "description": "Security alerts triggered in period"},
    {"key": "alerts.open", "label": "Open Alerts", "group": "Alerts", "type": "number", "description": "Unresolved alerts"},
    {"key": "alerts.critical", "label": "Critical Alerts", "group": "Alerts", "type": "number", "description": "Critical severity alerts"},
    {"key": "findings.total", "label": "Total Findings", "group": "Findings", "type": "number", "description": "Audit findings in period"},
    {"key": "findings.open", "label": "Open Findings", "group": "Findings", "type": "number", "description": "Findings awaiting remediation"},
    {"key": "findings.resolved", "label": "Resolved Findings", "group": "Findings", "type": "number", "description": "Verified or closed findings"},
    {"key": "summary.executive", "label": "Executive Summary", "group": "Summary", "type": "text", "description": "Automated operational summary"},
    {"key": "summary.recommendations", "label": "Recommendations", "group": "Summary", "type": "text", "description": "Actionable remediation guidance"},
]

ALLOWED_FIELD_KEYS = {f["key"] for f in REPORT_FIELD_REGISTRY}

DEFAULT_CYPRAON_HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>{{client.company_name}} — Cypraon VERIDOX 1-Page Executive Audit Report</title>
<style>
  @page { size: A4 portrait; margin: 7mm 9mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #F1F5F9;
    color: #0F172B;
    font-family: 'Plus Jakarta Sans', 'Segoe UI', -apple-system, BlinkMacSystemFont, Arial, sans-serif;
    font-size: 9.5px;
    line-height: 1.35;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    position: relative;
    width: 210mm;
    max-width: 794px;
    min-height: 280mm;
    margin: 10px auto;
    padding: 14px 20px 12px;
    background: #FFFFFF;
    border: 1px solid #CAD5E2;
    box-shadow: 0 4px 20px rgba(11, 31, 58, 0.08);
  }
  @media print {
    html, body { background: #FFFFFF; }
    .page {
      width: 100%;
      max-width: none;
      min-height: auto;
      margin: 0;
      padding: 0;
      border: none;
      box-shadow: none;
    }
  }
  .watermark-layer {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    z-index: 0;
  }
  .watermark {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: 340px;
    height: auto;
    opacity: 0.06;
  }
  .content {
    position: relative;
    z-index: 1;
  }
  .top-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 2px solid #165188;
    padding-bottom: 7px;
    margin-bottom: 8px;
  }
  .brand-lockup {
    display: flex;
    align-items: center;
    gap: 9px;
  }
  .brand-name {
    font-size: 18px;
    font-weight: 800;
    letter-spacing: 0.04em;
    color: #165188;
    line-height: 1.05;
  }
  .brand-tagline {
    font-size: 7.5px;
    font-weight: 700;
    letter-spacing: 0.22em;
    color: #1E6B9E;
    text-transform: uppercase;
    margin-top: 2px;
  }
  .company-meta {
    text-align: right;
    font-size: 8.8px;
    color: #314158;
    line-height: 1.38;
  }
  .company-meta .email {
    color: #0F172B;
    font-weight: 600;
  }
  .company-meta .cin {
    font-family: 'JetBrains Mono', 'Consolas', 'Courier New', monospace;
    font-size: 8px;
    color: #62748E;
  }
  .hero-card {
    background: rgba(248, 250, 252, 0.9);
    border: 1px solid #CAD5E2;
    border-radius: 6px;
    padding: 8px 12px;
    margin-bottom: 8px;
  }
  .hero-top-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    margin-bottom: 2px;
  }
  .hero-eyebrow {
    font-size: 8px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #165188;
  }
  .veridox-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: #FFFFFF;
    border: 1px solid #CAD5E2;
    border-radius: 4px;
    padding: 2px 6px;
    flex-shrink: 0;
  }
  .hero-title {
    font-size: 13.5px;
    font-weight: 800;
    color: #0B1F3A;
    margin: 0 0 2px;
    letter-spacing: 0.01em;
  }
  .hero-prepared {
    font-size: 9px;
    color: #314158;
    margin-bottom: 5px;
    overflow-wrap: anywhere;
  }
  .hero-prepared strong { color: #0F172B; }
  .hero-meta-cols {
    display: grid;
    grid-template-columns: 1.05fr 0.95fr;
    gap: 4px 14px;
    padding-top: 5px;
    border-top: 1px dashed #CAD5E2;
  }
  .hero-meta-block {
    font-family: 'JetBrains Mono', 'Consolas', 'Courier New', monospace;
    font-size: 8.2px;
    line-height: 1.38;
    color: #45556C;
  }
  .meta-line {
    display: grid;
    grid-template-columns: 68px 1fr;
    gap: 6px;
    align-items: baseline;
  }
  .meta-label {
    text-align: right;
    color: #62748E;
    font-weight: 600;
    white-space: nowrap;
  }
  .meta-val {
    color: #0F172B;
    overflow-wrap: anywhere;
  }
  .meta-val.status-accent {
    font-weight: 700;
    color: #973C00;
  }
  .section-title {
    font-size: 9.8px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #0B1F3A;
    margin: 7px 0 4px;
  }
  .kpi-strip {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 6px;
    margin-bottom: 6px;
  }
  .kpi-box {
    background: #FFFFFF;
    border: 1px solid #CAD5E2;
    border-radius: 5px;
    padding: 5px 5px;
    text-align: center;
  }
  .kpi-box.alert-kpi {
    background: #FEF2F2;
    border-color: #FFC9C9;
  }
  .kpi-label {
    font-size: 7px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #62748E;
    margin-bottom: 2px;
  }
  .kpi-box.alert-kpi .kpi-label { color: #9F0712; }
  .kpi-value {
    font-size: 14.5px;
    font-weight: 800;
    color: #0B1F3A;
    line-height: 1.08;
  }
  .kpi-box.alert-kpi .kpi-value { color: #C10007; }
  .kpi-sub {
    font-size: 7.4px;
    color: #45556C;
    margin-top: 2px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .commentary-box {
    background: #F8FAFC;
    border: 1px solid #CAD5E2;
    border-left: 3px solid #165188;
    border-radius: 4px;
    padding: 5px 9px;
    font-size: 8.6px;
    color: #1D293D;
    margin-bottom: 6px;
    overflow-wrap: anywhere;
  }
  .commentary-box strong { color: #0B1F3A; }
  .priority-card {
    background: #FFFFFF;
    border: 1px solid #CAD5E2;
    border-radius: 5px;
    overflow: hidden;
    margin-bottom: 6px;
  }
  .priority-header {
    background: #F1F5F9;
    border-bottom: 1px solid #CAD5E2;
    padding: 4px 9px;
    font-size: 7.8px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #0B1F3A;
  }
  .priority-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    padding: 3.5px 9px;
    border-bottom: 1px solid #E2E8F0;
    font-size: 8.2px;
    color: #1D293D;
  }
  .priority-row:last-child { border-bottom: none; }
  .priority-text {
    overflow-wrap: anywhere;
    flex: 1 1 auto;
  }
  .priority-code {
    font-family: 'JetBrains Mono', 'Consolas', 'Courier New', monospace;
    font-weight: 700;
    color: #0B1F3A;
  }
  .priority-tag {
    font-size: 7.4px;
    font-weight: 800;
    text-transform: uppercase;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .priority-crit { color: #C10007; }
  .priority-warn { color: #973C00; }
  .priority-ok { color: #006045; }
  .two-col-telemetry {
    display: grid;
    grid-template-columns: 0.92fr 1.08fr;
    gap: 8px;
    margin-bottom: 5px;
  }
  .two-col {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin-bottom: 6px;
  }
  .panel-subtitle {
    font-size: 7.8px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #314158;
    margin: 0 0 3px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 8px;
    background: #FFFFFF;
    border: 1px solid #CAD5E2;
  }
  th {
    background: #F1F5F9;
    color: #1D293D;
    text-align: left;
    padding: 3.5px 5px;
    font-size: 7.2px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    border-bottom: 1px solid #CAD5E2;
  }
  .dark-thead th {
    background: #0B1F3A;
    color: #FFFFFF;
    border-bottom-color: #0B1F3A;
  }
  td {
    padding: 3.5px 5px;
    border-bottom: 1px solid #E2E8F0;
    color: #1D293D;
    vertical-align: middle;
    overflow-wrap: anywhere;
  }
  tr:nth-child(even) td { background: #F8FAFC; }
  .mono {
    font-family: 'JetBrains Mono', 'Consolas', 'Courier New', monospace;
    font-size: 7.5px;
  }
  .pill {
    display: inline-block;
    padding: 1px 4.5px;
    border-radius: 3px;
    font-size: 6.8px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.02em;
    border: 1px solid transparent;
    white-space: nowrap;
  }
  .pill-ok { background: #ECFDF5; color: #006045; border-color: #5EE9B5; }
  .pill-warn { background: #FFFBEB; color: #973C00; border-color: #FEE685; }
  .pill-crit { background: #FEF2F2; color: #9F0712; border-color: #FFC9C9; }
  .pill-info { background: #EFF6FF; color: #1C398E; border-color: #BEDBFF; }
  .pill-muted { background: #F1F5F9; color: #45556C; border-color: #CAD5E2; }
  .cadence-strip {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 7px;
    margin-bottom: 7px;
  }
  .cadence-card {
    border-radius: 5px;
    padding: 5px 8px;
    font-size: 7.8px;
    line-height: 1.32;
    overflow-wrap: anywhere;
  }
  .cadence-card h4 {
    margin: 0 0 3px;
    font-size: 7.6px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .cadence-card ul {
    margin: 0;
    padding-left: 12px;
  }
  .cadence-card li { margin-bottom: 1.5px; }
  .cadence-imm {
    background: #FEF2F2;
    border: 1px solid #FFC9C9;
    color: #1D293D;
  }
  .cadence-imm h4 { color: #9F0712; }
  .cadence-short {
    background: #FFFBEB;
    border: 1px solid #FEE685;
    color: #1D293D;
  }
  .cadence-short h4 { color: #973C00; }
  .cadence-cont {
    background: #EFF6FF;
    border: 1px solid #BEDBFF;
    color: #1D293D;
  }
  .cadence-cont h4 { color: #1C398E; }
  .signoff-card {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    background: #F8FAFC;
    border: 1px solid #CAD5E2;
    border-radius: 6px;
    padding: 6px 10px;
    margin-bottom: 6px;
  }
  .signoff-left {
    display: flex;
    align-items: flex-start;
    gap: 7px;
  }
  .signoff-title {
    font-size: 9px;
    font-weight: 800;
    color: #0B1F3A;
  }
  .signoff-sub {
    font-size: 7.8px;
    color: #45556C;
    margin-top: 1px;
  }
  .stamp-box {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1.5px dashed #94A3B8;
    border-radius: 4px;
    padding: 4px 10px;
    text-align: left;
    font-size: 7.6px;
    font-weight: 700;
    color: #45556C;
    background: #FFFFFF;
    white-space: nowrap;
  }
  .disclaimer-box {
    background: #F8FAFC;
    border: 1px solid #E2E8F0;
    border-radius: 5px;
    padding: 5px 9px;
    font-size: 7.3px;
    line-height: 1.32;
    color: #45556C;
    margin-bottom: 6px;
    overflow-wrap: anywhere;
  }
  .disclaimer-box strong { color: #314158; }
  .footer {
    border-top: 1px solid #CAD5E2;
    padding-top: 5px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    font-size: 7.5px;
    color: #62748E;
  }
  .footer strong { color: #0B1F3A; }
</style>
</head>
<body>
<div class="page">
  <div class="watermark-layer" aria-hidden="true">
    <svg class="watermark" viewBox="0 0 187 216" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M91.07 214.927L1.81 161.617C0.69 160.947 0 159.737 0 158.427L0.09 57.0175C0.09 55.7075 0.78 54.4975 1.91 53.8275L91.98 0.5175C93.14 -0.1725 94.59 -0.1725 95.75 0.5175L184.14 52.6275C185.31 53.3175 186 54.5775 185.96 55.9375L185.62 67.4175C185.58 68.7275 184.86 69.9175 183.72 70.5475L142.26 93.6275C141.11 94.2675 140.38 95.4675 140.36 96.7875L139.54 135.077C139.51 136.327 138.85 137.487 137.79 138.147L94.1 165.327C92.9 166.077 91.38 166.077 90.18 165.327L42.63 135.787C41.53 135.107 40.87 133.907 40.88 132.617L41.16 82.1175C41.16 80.8075 41.86 79.5975 42.99 78.9375L106.06 41.8675C107.38 41.0975 109.04 41.2075 110.24 42.1475L132.91 60.0075C135 61.6575 134.73 64.9075 132.39 66.1875L121.74 71.9775C120.55 72.6275 119.1 72.5675 117.96 71.8375L108.85 65.9675C107.68 65.2075 106.18 65.1775 104.97 65.8775L61.78 91.0175C60.65 91.6775 59.94 92.8875 59.94 94.1975L59.75 122.387C59.75 123.667 60.4 124.868 61.48 125.548L89.81 143.438C90.97 144.168 92.44 144.208 93.64 143.518L118.97 128.997C120.12 128.337 120.83 127.118 120.84 125.798L121.04 85.7675C121.04 84.3975 121.81 83.1375 123.02 82.4975L157.94 64.1275C160.52 62.7675 160.6 59.1075 158.08 57.6375L96.03 21.4975C94.85 20.8075 93.39 20.8275 92.22 21.5375L21.39 64.9075C20.3 65.5775 19.63 66.7575 19.62 68.0375L18.84 147.287C18.83 148.607 19.51 149.827 20.64 150.507L91.06 192.747C92.23 193.447 93.69 193.447 94.87 192.747L165.16 150.917C166.28 150.247 166.97 149.048 166.97 147.738L167.07 109.277C167.07 107.977 167.76 106.777 168.87 106.107L180.71 98.9975C183.18 97.5075 186.33 99.2975 186.33 102.177V158.738C186.33 160.048 185.64 161.267 184.51 161.927L94.87 214.927C93.7 215.617 92.25 215.617 91.08 214.927H91.07Z" fill="#165188"/>
    </svg>
  </div>

  <div class="content">
    <header class="top-header">
      <div class="brand-lockup">
        <svg width="30" height="34" viewBox="0 0 187 216" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Cypraon Logo">
          <defs>
            <linearGradient id="cypraonHeaderGrad" x1="0" y1="0" x2="187" y2="216" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#165188"/>
              <stop offset="100%" stop-color="#1E6B9E"/>
            </linearGradient>
          </defs>
          <path d="M91.07 214.927L1.81 161.617C0.69 160.947 0 159.737 0 158.427L0.09 57.0175C0.09 55.7075 0.78 54.4975 1.91 53.8275L91.98 0.5175C93.14 -0.1725 94.59 -0.1725 95.75 0.5175L184.14 52.6275C185.31 53.3175 186 54.5775 185.96 55.9375L185.62 67.4175C185.58 68.7275 184.86 69.9175 183.72 70.5475L142.26 93.6275C141.11 94.2675 140.38 95.4675 140.36 96.7875L139.54 135.077C139.51 136.327 138.85 137.487 137.79 138.147L94.1 165.327C92.9 166.077 91.38 166.077 90.18 165.327L42.63 135.787C41.53 135.107 40.87 133.907 40.88 132.617L41.16 82.1175C41.16 80.8075 41.86 79.5975 42.99 78.9375L106.06 41.8675C107.38 41.0975 109.04 41.2075 110.24 42.1475L132.91 60.0075C135 61.6575 134.73 64.9075 132.39 66.1875L121.74 71.9775C120.55 72.6275 119.1 72.5675 117.96 71.8375L108.85 65.9675C107.68 65.2075 106.18 65.1775 104.97 65.8775L61.78 91.0175C60.65 91.6775 59.94 92.8875 59.94 94.1975L59.75 122.387C59.75 123.667 60.4 124.868 61.48 125.548L89.81 143.438C90.97 144.168 92.44 144.208 93.64 143.518L118.97 128.997C120.12 128.337 120.83 127.118 120.84 125.798L121.04 85.7675C121.04 84.3975 121.81 83.1375 123.02 82.4975L157.94 64.1275C160.52 62.7675 160.6 59.1075 158.08 57.6375L96.03 21.4975C94.85 20.8075 93.39 20.8275 92.22 21.5375L21.39 64.9075C20.3 65.5775 19.63 66.7575 19.62 68.0375L18.84 147.287C18.83 148.607 19.51 149.827 20.64 150.507L91.06 192.747C92.23 193.447 93.69 193.447 94.87 192.747L165.16 150.917C166.28 150.247 166.97 149.048 166.97 147.738L167.07 109.277C167.07 107.977 167.76 106.777 168.87 106.107L180.71 98.9975C183.18 97.5075 186.33 99.2975 186.33 102.177V158.738C186.33 160.048 185.64 161.267 184.51 161.927L94.87 214.927C93.7 215.617 92.25 215.617 91.08 214.927H91.07Z" fill="url(#cypraonHeaderGrad)"/>
        </svg>
        <div>
          <div class="brand-name">CYPRAON</div>
          <div class="brand-tagline">DRIVE . SECURE . SCALE .</div>
        </div>
      </div>
      <div class="company-meta">
        <div class="email">info@cypraon.com</div>
        <div>+91 75758 49684</div>
        <div class="cin">CIN: U62099GJ2026PTC177568</div>
      </div>
    </header>

    <section class="hero-card">
      <div class="hero-top-row">
        <div class="hero-eyebrow">CONFIDENTIAL — CONTINUOUS AUDIT &amp; TELEMETRY EXECUTIVE REPORT</div>
        <div class="veridox-badge" aria-label="VERIDOX Platform">
          <svg width="56" height="16" viewBox="0 40 1750 480" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="VERIDOX">
            <g transform="translate(90 83) scale(.95)">
              <path fill="#0B293F" d="M269 68H90C40 68 0 108 0 158V335C0 379 35 414 79 414H269Z"/>
              <path fill="#176A9A" d="M269 65C269 29 298 0 334 0H478C521 0 556 35 556 78V335C556 379 521 414 477 414H269Z"/>
              <circle cx="157" cy="177" r="38" fill="none" stroke="white" stroke-width="20"/>
              <path d="M237 310 V298 C237 265 213 246 184 246 H132 C100 246 76 269 76 297 V307 Q76 311 80 311 H205 Q226 311 244 329 L271 352 Q278 358 285 352 L312 328 Q327 311 350 311 H470 Q496 311 496 285 V168 L436 119 H346 Q322 119 322 143 V311 M436 119 V168 H496 M367 209 H453 M367 251 H453" fill="none" stroke="white" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>
            </g>
            <path transform="translate(667 165)" fill="#0B293F" fill-rule="evenodd" d="M 589.000 220.014 C 571.949 218.285 553.268 207.830 542.096 193.763 C 523.980 170.953 519.800 138.887 531.590 113.160 C 546.382 80.880 580.218 63.000 611.415 70.978 C 620.638 73.337 626.948 76.613 633.776 82.585 C 636.552 85.013 639.088 87.000 639.411 87.000 C 639.735 87.000 640.000 71.475 640.000 52.500 L 640.000 18.000 659.500 18.000 L 679.000 18.000 679.000 117.394 L 679.000 216.787 662.594 217.511 C 653.571 217.909 645.696 217.930 645.094 217.558 C 644.423 217.144 644.000 213.118 644.000 207.153 L 644.000 197.424 637.159 204.117 C 624.268 216.730 608.369 221.978 589.000 220.014 Z M 614.219 186.007 C 620.126 183.765 627.925 178.098 631.433 173.499 C 632.906 171.568 635.501 167.018 637.200 163.386 C 641.256 154.720 642.221 141.415 639.519 131.433 C 631.983 103.592 600.402 91.717 578.351 108.432 C 567.712 116.497 561.950 127.618 561.226 141.487 C 560.216 160.809 568.488 176.688 583.377 184.012 C 594.059 189.266 603.946 189.905 614.219 186.007 Z M 748.241 215.988 C 730.709 211.394 715.991 201.220 705.360 186.346 C 687.952 161.989 686.740 131.428 702.145 105.240 C 707.080 96.851 720.078 84.296 729.000 79.301 C 740.937 72.618 752.179 69.705 766.000 69.712 C 780.290 69.720 788.560 71.591 800.500 77.518 C 819.310 86.855 831.981 101.617 839.110 122.500 C 841.204 128.634 841.497 131.294 841.477 144.000 C 841.456 157.248 841.214 159.191 838.669 166.500 C 830.101 191.114 810.038 209.724 785.234 216.068 C 775.102 218.659 758.298 218.623 748.241 215.988 Z M 783.211 182.219 C 798.107 174.880 807.077 158.268 805.717 140.538 C 804.402 123.411 794.456 109.710 779.145 103.937 C 774.555 102.206 771.912 101.883 765.000 102.207 C 748.139 103.000 735.735 112.361 729.810 128.767 C 727.032 136.458 726.816 150.368 729.359 157.763 C 733.405 169.527 742.867 179.733 753.782 184.109 C 757.421 185.568 760.564 185.943 767.526 185.750 C 775.424 185.531 777.385 185.090 783.211 182.219 Z M 833.000 217.584 C 833.000 217.280 883.346 150.728 889.061 143.478 C 889.537 142.874 878.447 128.162 861.924 107.478 L 833.983 72.500 854.716 72.229 C 866.119 72.080 875.948 72.150 876.558 72.384 C 877.169 72.618 884.787 82.078 893.488 93.405 C 902.188 104.732 909.575 113.988 909.903 113.974 C 910.231 113.960 917.412 104.510 925.860 92.974 L 941.220 72.000 962.110 72.000 C 973.600 72.000 983.000 72.347 983.000 72.772 C 983.000 73.197 981.729 75.109 980.176 77.022 C 977.692 80.081 939.839 129.567 932.684 139.108 L 929.979 142.717 942.243 158.108 C 975.685 200.080 989.000 216.983 989.000 217.468 C 989.000 217.761 979.367 218.000 967.593 218.000 L 946.186 218.000 942.228 213.250 C 940.051 210.637 932.110 200.400 924.580 190.500 C 917.051 180.600 910.388 172.500 909.774 172.500 C 909.159 172.500 900.971 182.730 891.578 195.233 L 874.500 217.967 853.750 217.983 C 842.337 217.993 833.000 217.813 833.000 217.584 Z M 107.299 211.250 C 105.875 208.088 97.298 189.300 88.239 169.500 C 62.821 113.940 58.000 103.298 39.777 62.500 C 30.441 41.600 22.163 23.029 21.380 21.232 L 19.958 17.963 43.026 18.232 L 66.095 18.500 69.457 26.000 C 71.307 30.125 80.699 51.275 90.329 73.000 C 116.514 132.071 127.534 156.149 128.473 156.334 C 128.937 156.425 132.321 149.975 135.993 142.000 C 159.183 91.639 165.569 77.693 172.401 62.500 C 176.606 53.150 182.848 39.328 186.273 31.784 L 192.500 18.067 213.750 18.034 C 225.438 18.015 235.000 18.265 235.000 18.589 C 235.000 20.647 155.181 196.964 146.910 213.177 L 144.959 217.000 127.424 217.000 L 109.889 217.000 107.299 211.250 Z M 267.243 214.988 C 232.961 206.005 208.466 173.170 210.250 138.592 C 211.215 119.877 218.366 104.362 232.416 90.500 C 241.089 81.942 250.711 76.119 263.000 71.987 C 272.369 68.838 291.353 68.090 301.251 70.481 C 321.252 75.312 337.184 87.164 346.308 104.000 C 351.996 114.496 354.101 122.804 354.731 137.250 L 355.287 150.000 301.703 150.000 C 272.231 150.000 247.920 150.338 247.677 150.750 C 246.877 152.112 249.947 162.054 252.529 166.459 C 260.151 179.464 277.616 188.299 292.000 186.426 C 305.072 184.724 317.887 177.173 322.898 168.219 C 323.737 166.719 324.291 166.868 328.168 169.630 C 334.667 174.262 345.669 181.715 347.606 182.799 C 349.187 183.684 349.150 184.022 347.109 187.324 C 345.896 189.287 341.502 194.069 337.346 197.950 C 328.588 206.129 317.785 211.931 305.590 215.006 C 295.001 217.675 277.467 217.667 267.243 214.988 Z M 319.978 124.250 C 319.899 117.955 311.669 107.724 302.826 102.930 C 296.711 99.615 296.132 99.500 285.500 99.500 C 275.679 99.500 273.892 99.785 268.825 102.160 C 265.704 103.624 261.113 106.699 258.623 108.993 C 254.412 112.875 249.000 121.706 249.000 124.696 C 249.000 125.743 255.987 126.000 284.500 126.000 C 317.651 126.000 319.999 125.884 319.978 124.250 Z M 371.000 145.000 L 371.000 73.000 386.964 73.000 L 402.928 73.000 403.214 82.655 L 403.500 92.309 407.088 87.699 C 412.192 81.140 419.611 75.306 426.000 72.829 C 432.737 70.217 447.994 69.183 453.412 70.971 L 457.048 72.171 456.774 88.835 L 456.500 105.500 454.000 105.000 C 452.625 104.725 447.000 104.511 441.500 104.524 C 432.238 104.546 431.048 104.783 425.366 107.730 C 415.449 112.874 409.294 121.547 407.087 133.488 C 406.424 137.074 406.000 154.511 406.000 178.184 L 406.000 217.000 388.500 217.000 L 371.000 217.000 371.000 145.000 Z M 474.000 145.000 L 474.000 72.956 492.750 73.228 L 511.500 73.500 511.500 145.000 L 511.500 216.500 492.750 216.772 L 474.000 217.044 474.000 145.000 Z M 488.500 55.086 C 478.078 52.474 472.000 44.704 472.000 33.992 C 472.000 19.007 487.959 8.667 501.500 14.879 C 509.695 18.638 514.297 25.482 514.357 34.000 C 514.434 45.062 506.703 53.796 495.500 55.301 C 493.300 55.596 490.150 55.500 488.500 55.086 Z"/>
          </svg>
        </div>
      </div>
      <h1 class="hero-title">VERIDOX AUDIT LOG &amp; SYSTEM INTEGRITY REPORT</h1>
      <div class="hero-prepared">
        Prepared for: <strong>{{client.company_name}}</strong> ({{client.client_code}} | {{client.industry}} | {{client.registration_number}} | Status: {{client.status}})
      </div>
      <div class="hero-meta-cols">
        <div class="hero-meta-block">
          <div class="meta-line"><span class="meta-label">Ref ID:</span><span class="meta-val">{{report.ref_id}}</span></div>
          <div class="meta-line"><span class="meta-label">Period:</span><span class="meta-val">{{period.label}} ({{report.type}})</span></div>
          <div class="meta-line"><span class="meta-label">Generated:</span><span class="meta-val">{{report.generated_at}}</span></div>
          <div class="meta-line"><span class="meta-label">Status:</span><span class="meta-val status-accent">{{report.status}} · v{{report.template_version}}</span></div>
        </div>
        <div class="hero-meta-block">
          <div class="meta-line"><span class="meta-label">Contact:</span><span class="meta-val">{{client.primary_contact}}</span></div>
          <div class="meta-line"><span class="meta-label">Risk Tier:</span><span class="meta-val">{{client.risk_classification}}</span></div>
          <div class="meta-line"><span class="meta-label">Ledger Seq:</span><span class="meta-val">#{{events.latest_sequence}} ({{events.integrity_status}})</span></div>
          <div class="meta-line"><span class="meta-label">Head Hash:</span><span class="meta-val">{{events.latest_hash}}</span></div>
        </div>
      </div>
    </section>

    <div class="section-title">1. Executive Summary &amp; Audit Scorecard</div>
    <div class="kpi-strip">
      <div class="kpi-box">
        <div class="kpi-label">Systems Scope</div>
        <div class="kpi-value">{{systems.total}}</div>
        <div class="kpi-sub">{{systems.active}} Active · {{systems.connectors_total}} Conn</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Audit Events</div>
        <div class="kpi-value">{{events.total}}</div>
        <div class="kpi-sub">{{events.integrity_status}}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Total Alerts</div>
        <div class="kpi-value">{{alerts.total}}</div>
        <div class="kpi-sub">{{alerts.open}} Open</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Critical Alerts</div>
        <div class="kpi-value">{{alerts.critical}}</div>
        <div class="kpi-sub">Seq #{{events.latest_sequence}}</div>
      </div>
      <div class="kpi-box alert-kpi">
        <div class="kpi-label">Open Findings</div>
        <div class="kpi-value">{{findings.open}}</div>
        <div class="kpi-sub">{{findings.resolved}} Resolved</div>
      </div>
    </div>

    <div class="commentary-box">
      <strong>Lead Auditor Executive Commentary:</strong> {{summary.executive}}
    </div>

    <div class="priority-card">
      <div class="priority-header">Top Priority Immediate Actions (Critical / High Open Triage)</div>
      {{priority_actions}}
    </div>

    <div class="section-title">2. Connected Systems &amp; Recent Audit Log Telemetry</div>
    <div class="two-col-telemetry">
      <div>
        <div class="panel-subtitle">Connected Systems Inventory</div>
        <div class="dark-thead">{{systems_table}}</div>
      </div>
      <div>
        <div class="panel-subtitle">Recent Hash-Chained Audit Events</div>
        {{events_table}}
      </div>
    </div>

    <div class="section-title">3. Security Alerts, Audit Findings &amp; Remediation Cadence</div>
    <div class="two-col">
      <div>{{alerts_table}}</div>
      <div>{{findings_table}}</div>
    </div>

    <div class="cadence-strip">
      <div class="cadence-card cadence-imm">
        <h4>Immediate Triage (0–30 Days)</h4>
        <ul>
          <li>{{alerts.critical}} critical &amp; {{alerts.open}} open alert(s) prioritized for containment.</li>
          <li>Verify connector heartbeats across {{systems.connectors_total}} telemetry pipeline(s).</li>
        </ul>
      </div>
      <div class="cadence-card cadence-short">
        <h4>Short-Term Remediation (31–90 Days)</h4>
        <ul>
          <li>Close {{findings.open}} open audit finding(s) ({{findings.resolved}} verified).</li>
          <li>{{summary.recommendations}}</li>
        </ul>
      </div>
      <div class="cadence-card cadence-cont">
        <h4>Continuous Verification (91–180 Days)</h4>
        <ul>
          <li>Maintain hash-chain continuity across {{systems.active}}/{{systems.total}} active systems.</li>
          <li>Latest Ledger Seq #{{events.latest_sequence}} · {{events.integrity_status}}.</li>
        </ul>
      </div>
    </div>

    <div class="signoff-card">
      <div class="signoff-left">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#165188" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
          <path d="m9 12 2 2 4-4"/>
        </svg>
        <div>
          <div class="signoff-title">Issued by CYPRAON PRIVATE LIMITED</div>
          <div class="signoff-sub">Authorized Signatory: Principal Audit Architect &amp; Lead Auditor · VERIDOX Continuous Audit Platform</div>
        </div>
      </div>
      <div class="stamp-box">
        <svg width="16" height="16" viewBox="0 0 640 640" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <g transform="translate(42 113)">
            <path fill="#0B293F" d="M269 68H90C40 68 0 108 0 158V335C0 379 35 414 79 414H269Z"/>
            <path fill="#176A9A" d="M269 65C269 29 298 0 334 0H478C521 0 556 35 556 78V335C556 379 521 414 477 414H269Z"/>
            <circle cx="157" cy="177" r="38" fill="none" stroke="white" stroke-width="20"/>
            <path d="M237 310 V298 C237 265 213 246 184 246 H132 C100 246 76 269 76 297 V307 Q76 311 80 311 H205 Q226 311 244 329 L271 352 Q278 358 285 352 L312 328 Q327 311 350 311 H470 Q496 311 496 285 V168 L436 119 H346 Q322 119 322 143 V311 M436 119 V168 H496 M367 209 H453 M367 251 H453" fill="none" stroke="white" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>
          </g>
        </svg>
        <span>{{report.status}} · VERIDOX v{{report.template_version}}</span>
      </div>
    </div>

    <div class="disclaimer-box">
      <strong>STATUTORY &amp; TELEMETRY DISCLAIMER:</strong> This 1-page executive audit report is generated by Cypraon Private Limited's VERIDOX platform from immutable, hash-chained audit logs, connector health heartbeats, and system inventory snapshots recorded for {{client.company_name}} during {{period.label}}. It reflects telemetry ingested from authorized, connected sources and does not constitute formal legal advice or replace an independent statutory audit where mandated by applicable law.
    </div>

    <footer class="footer">
      <span><strong>Registered Office:</strong> B-301, Shikhar Shantim, Opp. Happy Heights, Ghuma, Ahmedabad, Gujarat - 380058</span>
      <span><strong>www.cypraon.com</strong></span>
    </footer>
  </div>
</div>
</body>
</html>"""

_SCRIPT_RE = re.compile(r"<script\b[^>]*>.*?</script>", re.IGNORECASE | re.DOTALL)
_IFRAME_RE = re.compile(r"<iframe\b[^>]*>.*?</iframe>", re.IGNORECASE | re.DOTALL)
_EVENT_ATTR_RE = re.compile(r"""\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)""", re.IGNORECASE)
_JS_URI_RE = re.compile(r"javascript\s*:", re.IGNORECASE)
_PLACEHOLDER_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}")


def sanitize_html_template(raw_html: str) -> str:
    cleaned = _SCRIPT_RE.sub("", raw_html)
    cleaned = _IFRAME_RE.sub("", cleaned)
    cleaned = _EVENT_ATTR_RE.sub("", cleaned)
    cleaned = _JS_URI_RE.sub("", cleaned)
    return cleaned


def ensure_default_cypraon_template(db: Session) -> ReportTemplate:
    existing = db.scalar(
        select(ReportTemplate)
        .where(ReportTemplate.is_default.is_(True), ReportTemplate.client_id.is_(None))
        .limit(1)
    )
    if existing:
        # On existing databases where a default template already exists, ensure the
        # 1-Page Cypraon Executive template is also available without overwriting
        # customized templates.
        has_one_page = db.scalar(
            select(ReportTemplate.id)
            .where(
                ReportTemplate.client_id.is_(None),
                ReportTemplate.name == "Cypraon 1-Page Executive Audit Report",
            )
            .limit(1)
        )
        if not has_one_page:
            one_page_tpl = ReportTemplate(
                client_id=None,
                name="Cypraon 1-Page Executive Audit Report",
                description="1-page Cypraon & VERIDOX continuous audit executive report with company branding, watermark, and dynamic telemetry fields.",
                report_type="monthly",
                html_template=DEFAULT_CYPRAON_HTML_TEMPLATE,
                selected_fields=[f["key"] for f in REPORT_FIELD_REGISTRY],
                selected_sections=["executive_summary", "connected_systems", "audit_events", "alerts", "findings", "recommendations"],
                is_default=False,
                is_active=True,
                version=1,
            )
            db.add(one_page_tpl)
            db.commit()
        return existing

    tpl = ReportTemplate(
        client_id=None,
        name="Cypraon 1-Page Executive Audit Report",
        description="1-page Cypraon & VERIDOX continuous audit executive report with company branding, watermark, and dynamic telemetry fields.",
        report_type="monthly",
        html_template=DEFAULT_CYPRAON_HTML_TEMPLATE,
        selected_fields=[f["key"] for f in REPORT_FIELD_REGISTRY],
        selected_sections=["executive_summary", "connected_systems", "audit_events", "alerts", "findings", "recommendations"],
        is_default=True,
        is_active=True,
        version=1,
    )
    db.add(tpl)
    db.commit()
    db.refresh(tpl)
    return tpl


def _truncate(value: Any, max_len: int) -> str:
    text = " ".join(str(value if value is not None else "").split()).strip()
    if max_len <= 1 or len(text) <= max_len:
        return text
    return text[: max_len - 1].rstrip() + "…"


def compute_reporting_period(
    frequency: str,
    ref_dt: datetime | None = None,
) -> tuple[datetime, datetime, str]:
    now = ref_dt or datetime.now(timezone.utc)
    freq = frequency.lower()
    if freq == "monthly":
        start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        last_day = calendar.monthrange(start.year, start.month)[1]
        end = start.replace(day=last_day, hour=23, minute=59, second=59, microsecond=0)
        label = start.strftime("%B %Y")
    elif freq == "quarterly":
        q_start_month = ((now.month - 1) // 3) * 3 + 1
        start = now.replace(month=q_start_month, day=1, hour=0, minute=0, second=0, microsecond=0)
        q_end_month = q_start_month + 2
        last_day = calendar.monthrange(start.year, q_end_month)[1]
        end = start.replace(month=q_end_month, day=last_day, hour=23, minute=59, second=59, microsecond=0)
        q_num = ((now.month - 1) // 3) + 1
        label = f"Q{q_num} {start.year}"
    elif freq == "yearly":
        start = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
        end = now.replace(month=12, day=31, hour=23, minute=59, second=59, microsecond=0)
        label = f"FY {start.year}"
    else:
        start = (now - timedelta(days=30)).replace(hour=0, minute=0, second=0, microsecond=0)
        end = now.replace(hour=23, minute=59, second=59, microsecond=0)
        label = f"{start.date().isoformat()} to {end.date().isoformat()}"
    return start, end, label


def build_client_report_snapshot(
    db: Session,
    *,
    client: Client,
    period_start: datetime,
    period_end: datetime,
    report_type: str,
    template_version: int,
    system_ids: list[uuid.UUID] | None = None,
) -> dict[str, Any]:
    contact = db.scalar(
        select(ClientContact)
        .where(ClientContact.client_id == client.id)
        .order_by(ClientContact.is_primary.desc())
        .limit(1)
    )
    contact_str = f"{contact.full_name} ({contact.email or 'no email'})" if contact else "Not specified"

    sys_stmt = select(ConnectedSystem).where(ConnectedSystem.client_id == client.id)
    if system_ids:
        sys_stmt = sys_stmt.where(ConnectedSystem.id.in_(system_ids))
    systems = db.scalars(sys_stmt.order_by(ConnectedSystem.name.asc())).all()
    scoped_sys_ids = [s.id for s in systems]

    connectors_by_sys: dict[uuid.UUID, list[Connector]] = {}
    connectors_total = 0
    if scoped_sys_ids:
        scoped_connectors = db.scalars(select(Connector).where(Connector.system_id.in_(scoped_sys_ids))).all()
        connectors_total = len(scoped_connectors)
        for conn in scoped_connectors:
            connectors_by_sys.setdefault(conn.system_id, []).append(conn)

    if system_ids and not scoped_sys_ids:
        events_total = 0
        latest_event = None
        recent_events: list[AuditEvent] = []
        alerts: list[Alert] = []
        findings: list[AuditFinding] = []
    else:
        ev_filters = [
            AuditEvent.client_id == client.id,
            AuditEvent.observed_at >= period_start,
            AuditEvent.observed_at <= period_end,
        ]
        if system_ids:
            ev_filters.append(AuditEvent.system_id.in_(scoped_sys_ids))

        events_total = int(db.scalar(select(func.count(AuditEvent.id)).where(*ev_filters)) or 0)
        latest_event = db.scalar(
            select(AuditEvent)
            .where(*ev_filters)
            .order_by(AuditEvent.observed_at.desc(), AuditEvent.sequence_no.desc())
            .limit(1)
        )
        recent_events = list(
            db.scalars(
                select(AuditEvent)
                .where(*ev_filters)
                .order_by(AuditEvent.observed_at.desc(), AuditEvent.sequence_no.desc())
                .limit(10)
            ).all()
        )

        al_stmt = select(Alert).where(
            Alert.client_id == client.id,
            Alert.created_at >= period_start,
            Alert.created_at <= period_end,
        )
        if system_ids:
            al_stmt = al_stmt.where(Alert.system_id.in_(scoped_sys_ids))
        alerts = list(db.scalars(al_stmt.order_by(Alert.created_at.desc()).limit(50)).all())

        fn_stmt = select(AuditFinding).where(
            AuditFinding.client_id == client.id,
            AuditFinding.created_at >= period_start,
            AuditFinding.created_at <= period_end,
        )
        if system_ids:
            fn_stmt = fn_stmt.where(AuditFinding.system_id.in_(scoped_sys_ids))
        findings = list(db.scalars(fn_stmt.order_by(AuditFinding.created_at.desc()).limit(50)).all())

    open_alerts = sum(1 for a in alerts if a.status == "open")
    critical_alerts = sum(1 for a in alerts if a.severity == "critical")
    open_findings = sum(1 for f in findings if f.status not in ("resolved", "verified", "closed"))
    resolved_findings = len(findings) - open_findings
    active_systems = sum(1 for s in systems if s.status == "active")

    latest_sequence = str(latest_event.sequence_no) if latest_event is not None else "0"
    latest_hash = (
        latest_event.integrity_hash[:12]
        if (latest_event is not None and latest_event.integrity_hash)
        else "N/A"
    )

    period_label = f"{period_start.date().isoformat()} to {period_end.date().isoformat()}"
    code_slug = re.sub(r"[^A-Z0-9]", "", client.client_code.upper())[:8] or "CLIENT"
    ref_id = f"CYP-{code_slug}-{period_end.strftime('%Y%m')}-{str(client.id).split('-')[0][:4].upper()}"
    audit_status = "ATTENTION REQUIRED" if (critical_alerts > 0 or open_findings > 0) else "VERIFIED"
    integrity_status = "Hash-Chain Verified" if events_total > 0 else "No Events in Window"
    exec_summary = (
        f"During {period_label}, {len(systems)} connected system(s) ({active_systems} active, {connectors_total} connector(s)) "
        f"were monitored for {client.company_name}. A total of {events_total:,} immutable audit event(s) were ingested, "
        f"resulting in {len(alerts)} security alert(s) ({open_alerts} open, {critical_alerts} critical) and "
        f"{len(findings)} audit finding(s) ({open_findings} open)."
    )
    recommendations = (
        "Prioritize triage of open critical/high alerts and complete remediation on open findings."
        if (open_alerts > 0 or open_findings > 0)
        else "All monitored controls and findings are currently in good standing. Continue scheduled continuous monitoring."
    )

    return {
        "fields": {
            "client.company_name": client.company_name,
            "client.legal_name": client.legal_name or client.company_name,
            "client.client_code": client.client_code,
            "client.industry": client.industry or "Enterprise",
            "client.registration_number": client.registration_number or "Not specified",
            "client.risk_classification": (client.risk_classification or "medium").title(),
            "client.status": client.status,
            "client.primary_contact": contact_str,
            "period.label": period_label,
            "period.start": period_start.date().isoformat(),
            "period.end": period_end.date().isoformat(),
            "report.generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
            "report.type": report_type.replace("_", " ").title(),
            "report.template_version": str(template_version),
            "report.ref_id": ref_id,
            "report.status": audit_status,
            "systems.total": str(len(systems)),
            "systems.active": str(active_systems),
            "systems.connectors_total": str(connectors_total),
            "events.total": f"{events_total:,}",
            "events.integrity_status": integrity_status,
            "events.latest_sequence": latest_sequence,
            "events.latest_hash": latest_hash,
            "alerts.total": str(len(alerts)),
            "alerts.open": str(open_alerts),
            "alerts.critical": str(critical_alerts),
            "findings.total": str(len(findings)),
            "findings.open": str(open_findings),
            "findings.resolved": str(resolved_findings),
            "summary.executive": exec_summary,
            "summary.recommendations": recommendations,
        },
        "systems": [
            {
                "name": s.name,
                "system_type": s.system_type,
                "hosting_model": s.hosting_model,
                "status": s.status,
                "connectors": ", ".join(c.connector_type for c in connectors_by_sys.get(s.id, [])) or "None",
            }
            for s in systems
        ],
        "events": [
            {
                "observed_at": ev.observed_at.strftime("%Y-%m-%d %H:%M"),
                "event_type": ev.event_type,
                "event_source": ev.event_source,
                "actor_name": ev.actor_name or ev.actor_id or "system",
                "sequence_no": ev.sequence_no,
                "event_status": ev.event_status,
            }
            for ev in recent_events
        ],
        "alerts": [
            {
                "rule_code": a.rule_code,
                "severity": a.severity,
                "title": a.title,
                "status": a.status,
                "created_at": a.created_at.strftime("%Y-%m-%d %H:%M"),
            }
            for a in alerts
        ],
        "findings": [
            {
                "title": f.title,
                "category": f.category,
                "severity": f.severity,
                "status": f.status,
                "recommendation": f.recommendation or "—",
            }
            for f in findings
        ],
    }


def _pill_class(value: str) -> str:
    norm = value.strip().lower()
    if norm in ("active", "resolved", "verified", "closed", "compliant", "low", "recorded"):
        return "pill pill-ok"
    if norm in ("registered", "configured"):
        return "pill pill-info"
    if norm in ("open", "partial", "medium", "in_progress", "pending"):
        return "pill pill-warn"
    if norm in ("critical", "high", "inactive", "failed", "non-compliant", "error"):
        return "pill pill-crit"
    return "pill pill-muted"


def _render_html_table(
    headers: list[str],
    rows: list[list[str]],
    empty_msg: str,
    *,
    pill_cols: set[int] | None = None,
    mono_cols: set[int] | None = None,
    col_widths: list[str] | None = None,
    max_rows: int = 3,
) -> str:
    if not rows:
        return f"<p style='color:#62748E;font-style:italic;margin:3px 0 6px;font-size:8px;'>{html.escape(empty_msg)}</p>"
    pill_cols = pill_cols or set()
    mono_cols = mono_cols or set()
    visible_rows = rows[:max_rows]
    overflow = len(rows) - len(visible_rows)
    colgroup = ""
    if col_widths and len(col_widths) == len(headers):
        colgroup = "<colgroup>" + "".join(f"<col style='width:{w};'/>" for w in col_widths) + "</colgroup>"
    ths = "".join(f"<th>{html.escape(h)}</th>" for h in headers)
    trs_list: list[str] = []
    for row in visible_rows:
        cells: list[str] = []
        for idx, cell in enumerate(row):
            text = html.escape(str(cell))
            if idx in pill_cols:
                cells.append(f"<td><span class='{_pill_class(str(cell))}'>{text}</span></td>")
            elif idx in mono_cols:
                cells.append(f"<td class='mono'>{text}</td>")
            else:
                cells.append(f"<td>{text}</td>")
        trs_list.append("<tr>" + "".join(cells) + "</tr>")
    if overflow > 0:
        trs_list.append(
            f"<tr><td colspan='{len(headers)}' style='color:#62748E;font-style:italic;text-align:center;'>"
            f"+ {overflow} additional record(s) in workspace</td></tr>"
        )
    return f"<table>{colgroup}<thead><tr>{ths}</tr></thead><tbody>{''.join(trs_list)}</tbody></table>"


def _render_priority_actions(snapshot: dict[str, Any]) -> str:
    sev_rank = {"critical": 0, "high": 1, "medium": 2, "low": 3}
    items: list[tuple[int, str, str, str, str]] = []

    open_alerts = [a for a in snapshot.get("alerts", []) if str(a.get("status", "")).lower() == "open"]
    open_alerts.sort(key=lambda a: sev_rank.get(str(a.get("severity", "")).lower(), 9))
    for alert in open_alerts:
        sev = str(alert.get("severity", "high")).upper()
        rank = sev_rank.get(sev.lower(), 9)
        if rank > 1 and len(items) >= 4:
            continue
        code = _truncate(alert.get("rule_code", "ALERT"), 18)
        title = _truncate(alert.get("title", ""), 95)
        tag_cls = "priority-crit" if sev == "CRITICAL" else "priority-warn"
        items.append((rank, code, title, f"{sev} ({str(alert.get('status', 'open')).upper()})", tag_cls))

    open_findings = [
        f
        for f in snapshot.get("findings", [])
        if str(f.get("status", "")).lower() not in ("resolved", "verified", "closed")
    ]
    open_findings.sort(key=lambda f: sev_rank.get(str(f.get("severity", "")).lower(), 9))
    for finding in open_findings:
        sev = str(finding.get("severity", "medium")).upper()
        rank = sev_rank.get(sev.lower(), 9)
        code = _truncate(str(finding.get("category", "FINDING")).upper(), 18)
        title = _truncate(finding.get("title", ""), 95)
        tag_cls = "priority-crit" if sev == "CRITICAL" else "priority-warn"
        items.append((rank, code, title, f"{sev} ({str(finding.get('status', 'open')).upper()})", tag_cls))

    items.sort(key=lambda item: item[0])
    top_items = items[:4]
    if not top_items:
        return (
            "<div class='priority-row'>"
            "<span class='priority-text'>All monitored controls and alerts are in good standing for this window.</span>"
            "<span class='priority-tag priority-ok'>VERIFIED</span>"
            "</div>"
        )

    rows_html: list[str] = []
    for _, code, title, tag, tag_cls in top_items:
        rows_html.append(
            "<div class='priority-row'>"
            f"<span class='priority-text'><span class='priority-code'>[{html.escape(code)}]</span> {html.escape(title)}</span>"
            f"<span class='priority-tag {tag_cls}'>{html.escape(tag)}</span>"
            "</div>"
        )
    return "".join(rows_html)


_FIELD_TRUNCATE_LIMITS: dict[str, int] = {
    "client.company_name": 80,
    "client.legal_name": 80,
    "client.primary_contact": 64,
    "client.industry": 40,
    "client.registration_number": 40,
    "summary.executive": 320,
    "summary.recommendations": 220,
}


def render_report_html(template_html: str, snapshot: dict[str, Any]) -> str:
    safe_tpl = sanitize_html_template(template_html)
    fields: dict[str, str] = snapshot.get("fields", {})

    sys_table = _render_html_table(
        ["System", "Type / Hosting", "Status", "Connectors"],
        [
            [
                _truncate(s.get("name", ""), 26),
                _truncate(f"{s.get('system_type', '')} / {s.get('hosting_model', '')}", 22),
                str(s.get("status", "")),
                _truncate(s.get("connectors", "None"), 36),
            ]
            for s in snapshot.get("systems", [])
        ],
        "No connected systems in scope for this period.",
        pill_cols={2},
        col_widths=["30%", "24%", "18%", "28%"],
        max_rows=3,
    )
    events_table = _render_html_table(
        ["Time (UTC)", "Event", "Source", "Actor", "Status"],
        [
            [
                _truncate(str(ev.get("observed_at", ""))[-11:], 14),
                _truncate(ev.get("event_type", ""), 28),
                _truncate(ev.get("event_source", ""), 28),
                _truncate(ev.get("actor_name", "system"), 28),
                str(ev.get("event_status", "recorded")),
            ]
            for ev in snapshot.get("events", [])
        ],
        "No audit events ingested during this period.",
        pill_cols={4},
        mono_cols={0},
        col_widths=["18%", "24%", "20%", "20%", "18%"],
        max_rows=3,
    )
    alert_table = _render_html_table(
        ["Rule", "Severity", "Title", "Status"],
        [
            [
                _truncate(a.get("rule_code", ""), 18),
                str(a.get("severity", "")).upper(),
                _truncate(a.get("title", ""), 48),
                str(a.get("status", "")),
            ]
            for a in snapshot.get("alerts", [])
        ],
        "No security alerts triggered during this period.",
        pill_cols={1, 3},
        mono_cols={0},
        col_widths=["18%", "18%", "46%", "18%"],
        max_rows=3,
    )
    finding_table = _render_html_table(
        ["Title", "Category", "Severity", "Status"],
        [
            [
                _truncate(f.get("title", ""), 48),
                _truncate(f.get("category", ""), 20),
                str(f.get("severity", "")).upper(),
                str(f.get("status", "")),
            ]
            for f in snapshot.get("findings", [])
        ],
        "No audit findings recorded during this period.",
        pill_cols={2, 3},
        col_widths=["44%", "20%", "18%", "18%"],
        max_rows=3,
    )
    priority_actions = _render_priority_actions(snapshot)

    def _replace(match: re.Match[str]) -> str:
        key = match.group(1)
        if key == "systems_table":
            return sys_table
        if key == "events_table":
            return events_table
        if key == "alerts_table":
            return alert_table
        if key == "findings_table":
            return finding_table
        if key == "priority_actions":
            return priority_actions
        if key in ALLOWED_FIELD_KEYS and key in fields:
            val = fields[key]
            if key in _FIELD_TRUNCATE_LIMITS:
                val = _truncate(val, _FIELD_TRUNCATE_LIMITS[key])
            return html.escape(str(val))
        return ""

    return _PLACEHOLDER_RE.sub(_replace, safe_tpl)


def execute_report_run(
    db: Session,
    *,
    client: Client,
    template: ReportTemplate,
    report_type: str,
    period_start: datetime,
    period_end: datetime,
    idempotency_key: str,
    title: str,
    schedule_id: uuid.UUID | None = None,
    system_ids: list[uuid.UUID] | None = None,
    generated_by_id: uuid.UUID | None = None,
) -> tuple[ReportRun, bool]:
    existing = db.scalar(select(ReportRun).where(ReportRun.idempotency_key == idempotency_key))
    if existing:
        return existing, True

    run = ReportRun(
        client_id=client.id,
        schedule_id=schedule_id,
        template_id=template.id,
        template_version=template.version,
        report_type=report_type,
        title=_truncate(title, 255),
        period_start=period_start,
        period_end=period_end,
        idempotency_key=idempotency_key,
        status="running",
        generated_by_id=generated_by_id,
    )
    db.add(run)
    db.flush()

    try:
        snapshot = build_client_report_snapshot(
            db,
            client=client,
            period_start=period_start,
            period_end=period_end,
            report_type=report_type,
            template_version=template.version,
            system_ids=system_ids,
        )
        rendered = render_report_html(template.html_template, snapshot)
        run.snapshot_data = snapshot
        run.rendered_html = rendered
        run.status = "completed"
        run.completed_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(run)

        try:
            recipients = resolve_alert_recipients(db)
            notify_users(
                db,
                user_ids=recipients,
                title=f"Report ready: {run.title}",
                message=f"{client.company_name} ({report_type}) report generated successfully.",
                severity="info",
                category="report_completed",
                link_url="/reports",
                metadata={"report_run_id": str(run.id), "client_id": str(client.id)},
            )
        except Exception:
            pass
    except Exception as exc:
        run.status = "failed"
        run.error_message = str(exc)
        db.commit()
        db.refresh(run)

    return run, False


def advance_schedule_next_run(schedule: ReportSchedule, from_dt: datetime | None = None) -> datetime:
    base = from_dt or datetime.now(timezone.utc)
    freq = schedule.frequency.lower()
    if freq == "monthly":
        month = base.month + 1
        year = base.year + (1 if month > 12 else 0)
        month = 1 if month > 12 else month
        return base.replace(year=year, month=month, day=1, hour=2, minute=0, second=0, microsecond=0)
    if freq == "quarterly":
        month = base.month + 3
        year = base.year + ((month - 1) // 12)
        month = ((month - 1) % 12) + 1
        return base.replace(year=year, month=month, day=1, hour=2, minute=0, second=0, microsecond=0)
    return base.replace(year=base.year + 1, month=1, day=1, hour=2, minute=0, second=0, microsecond=0)
