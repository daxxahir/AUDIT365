from __future__ import annotations

WORKER_QUEUES: tuple[str, ...] = (
    "event_ingestion",
    "event_processing",
    "connector_collection",
    "system_discovery",
    "configuration_snapshots",
    "configuration_comparison",
    "database_cdc",
    "application_monitoring",
    "api_monitoring",
    "authentication_monitoring",
    "runtime_monitoring",
    "infrastructure_monitoring",
    "evidence_processing",
    "finding_processing",
    "alert_processing",
    "report_generation",
    "integrity_verification",
    "backup_verification",
    "coverage_assessment",
    "agent_management",
    "ai_analysis",
)

DEFAULT_QUEUE = "event_processing"
