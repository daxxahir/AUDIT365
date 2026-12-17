"""PostgreSQL query optimization: stored procedures, functions, and composite/partial indexes."""
from __future__ import annotations

from alembic import op

revision = "0011_pg_routines_indexes"
down_revision = "0010_stage12_ai_intelligence"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # ------------------------------------------------------------------
    # 1. Composite, Partial, and Foreign-Key Indexes
    # ------------------------------------------------------------------
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_audit_events_system_seq_desc
        ON public.audit_events (system_id, sequence_no DESC);
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_audit_events_system_source_occurred
        ON public.audit_events (system_id, event_source, occurred_at DESC);
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_audit_events_client_occurred
        ON public.audit_events (client_id, occurred_at DESC);
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_legal_holds_client_active_partial
        ON public.legal_holds (client_id)
        WHERE active = true;
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_refresh_sessions_user_active_partial
        ON public.refresh_sessions (user_id)
        WHERE revoked_at IS NULL;
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_alerts_system_dedup_open_partial
        ON public.alerts (system_id, dedup_key)
        WHERE status = 'open';
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_anomaly_detections_system_rule_created
        ON public.anomaly_detections (system_id, rule_code, created_at DESC);
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_finding_comments_finding_id
        ON public.finding_comments (finding_id);
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_finding_status_history_finding_id
        ON public.finding_status_history (finding_id);
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_report_versions_report_id
        ON public.report_versions (report_id);
        """
    )

    # ------------------------------------------------------------------
    # 2. PostgreSQL Functions (SQL & PL/pgSQL, SECURITY INVOKER)
    # ------------------------------------------------------------------

    # 2a. Single-round-trip RBAC role + permission resolution
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.fn_get_user_roles_permissions(p_user_id uuid)
        RETURNS TABLE(role_name character varying, permission_code character varying)
        LANGUAGE sql
        STABLE
        SECURITY INVOKER
        AS $$
            SELECT DISTINCT
                r.name AS role_name,
                p.code AS permission_code
            FROM public.user_roles ur
            JOIN public.roles r ON r.id = ur.role_id
            LEFT JOIN public.role_permissions rp ON rp.role_id = r.id
            LEFT JOIN public.permissions p ON p.id = rp.permission_id
            WHERE ur.user_id = p_user_id;
        $$;
        """
    )

    # 2b. Single-round-trip client access check (global role OR engagement assignment)
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.fn_check_user_client_access(
            p_user_id uuid,
            p_client_id uuid
        )
        RETURNS boolean
        LANGUAGE sql
        STABLE
        SECURITY INVOKER
        AS $$
            SELECT EXISTS (
                SELECT 1
                FROM public.user_roles ur
                JOIN public.roles r ON r.id = ur.role_id
                LEFT JOIN public.role_permissions rp ON rp.role_id = r.id
                LEFT JOIN public.permissions p ON p.id = rp.permission_id
                WHERE ur.user_id = p_user_id
                  AND (r.name IN ('Super Admin', 'Audit Manager') OR p.code = 'engagements.approve')
            )
            OR EXISTS (
                SELECT 1
                FROM public.engagement_assignments ea
                JOIN public.audit_engagements ae ON ae.id = ea.engagement_id
                WHERE ea.user_id = p_user_id
                  AND ae.client_id = p_client_id
            );
        $$;
        """
    )

    # 2c. Concurrency-safe chain head lookup with optional transaction advisory lock
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.fn_get_system_chain_head(
            p_system_id uuid,
            p_acquire_lock boolean DEFAULT true
        )
        RETURNS TABLE(head_sequence bigint, head_hash character varying)
        LANGUAGE plpgsql
        VOLATILE
        SECURITY INVOKER
        AS $$
        DECLARE
            v_seq bigint;
            v_hash character varying;
        BEGIN
            IF p_acquire_lock THEN
                PERFORM pg_advisory_xact_lock(hashtext(p_system_id::text));
            END IF;

            SELECT ae.sequence_no, ae.integrity_hash
            INTO v_seq, v_hash
            FROM public.audit_events ae
            WHERE ae.system_id = p_system_id
            ORDER BY ae.sequence_no DESC
            LIMIT 1;

            IF NOT FOUND THEN
                RETURN QUERY SELECT 0::bigint, repeat('0', 64)::character varying;
            ELSE
                RETURN QUERY SELECT v_seq, v_hash;
            END IF;
        END;
        $$;
        """
    )

    # 2d. Batch fingerprint deduplication lookup (eliminates N+1 SELECTs in ingest_events)
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.fn_find_existing_event_fingerprints(
            p_system_id uuid,
            p_fingerprints text[]
        )
        RETURNS TABLE(event_fingerprint character varying, event_id uuid)
        LANGUAGE sql
        STABLE
        SECURITY INVOKER
        AS $$
            SELECT ae.event_fingerprint, ae.id
            FROM public.audit_events ae
            WHERE ae.system_id = p_system_id
              AND ae.event_fingerprint = ANY(p_fingerprints);
        $$;
        """
    )

    # 2e. Single-round-trip monitoring coverage + event count summary
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.fn_get_system_coverage_summary(p_system_id uuid)
        RETURNS TABLE(
            total_capabilities bigint,
            verified_capabilities bigint,
            event_count bigint
        )
        LANGUAGE sql
        STABLE
        SECURITY INVOKER
        AS $$
            SELECT
                (SELECT count(*) FROM public.monitoring_coverage mc WHERE mc.system_id = p_system_id) AS total_capabilities,
                (SELECT count(*) FROM public.monitoring_coverage mc WHERE mc.system_id = p_system_id AND mc.verified IS TRUE) AS verified_capabilities,
                (SELECT count(*) FROM public.audit_events ae WHERE ae.system_id = p_system_id) AS event_count;
        $$;
        """
    )

    # 2f. Atomic monitoring coverage upsert
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.fn_upsert_monitoring_coverage(
            p_client_id uuid,
            p_engagement_id uuid,
            p_system_id uuid,
            p_capability_key character varying,
            p_state character varying,
            p_supported boolean,
            p_authorized boolean,
            p_configured boolean,
            p_active boolean,
            p_verified boolean,
            p_gap_reason text
        )
        RETURNS TABLE(id uuid, capability_key character varying, state character varying)
        LANGUAGE plpgsql
        VOLATILE
        SECURITY INVOKER
        AS $$
        DECLARE
            v_now timestamptz := timezone('utc', now());
        BEGIN
            RETURN QUERY
            INSERT INTO public.monitoring_coverage (
                id,
                client_id,
                engagement_id,
                system_id,
                capability_key,
                state,
                supported,
                authorized,
                configured,
                active,
                verified,
                gap_reason,
                updated_at
            )
            VALUES (
                gen_random_uuid(),
                p_client_id,
                p_engagement_id,
                p_system_id,
                p_capability_key,
                p_state,
                p_supported,
                p_authorized,
                p_configured,
                p_active,
                p_verified,
                p_gap_reason,
                v_now
            )
            ON CONFLICT ON CONSTRAINT uq_system_capability_coverage
            DO UPDATE SET
                state = EXCLUDED.state,
                supported = EXCLUDED.supported,
                authorized = EXCLUDED.authorized,
                configured = EXCLUDED.configured,
                active = EXCLUDED.active,
                verified = EXCLUDED.verified,
                gap_reason = EXCLUDED.gap_reason,
                updated_at = v_now
            RETURNING
                public.monitoring_coverage.id,
                public.monitoring_coverage.capability_key,
                public.monitoring_coverage.state;
        END;
        $$;
        """
    )

    # ------------------------------------------------------------------
    # 3. PostgreSQL Stored Procedures (CALL, SECURITY INVOKER)
    # ------------------------------------------------------------------

    # 3a. Bulk revoke all active refresh sessions for a user
    op.execute(
        """
        CREATE OR REPLACE PROCEDURE public.sp_revoke_user_sessions(
            IN p_user_id uuid,
            IN p_revoked_at timestamptz,
            OUT revoked_count integer
        )
        LANGUAGE plpgsql
        SECURITY INVOKER
        AS $$
        BEGIN
            UPDATE public.refresh_sessions
            SET revoked_at = COALESCE(p_revoked_at, timezone('utc', now()))
            WHERE user_id = p_user_id
              AND revoked_at IS NULL;

            GET DIAGNOSTICS revoked_count = ROW_COUNT;
        END;
        $$;
        """
    )

    # 3b. Bulk revoke all active refresh sessions in a token family (reuse detection)
    op.execute(
        """
        CREATE OR REPLACE PROCEDURE public.sp_revoke_session_family(
            IN p_family_id uuid,
            IN p_revoked_at timestamptz,
            OUT revoked_count integer
        )
        LANGUAGE plpgsql
        SECURITY INVOKER
        AS $$
        BEGIN
            UPDATE public.refresh_sessions
            SET revoked_at = COALESCE(p_revoked_at, timezone('utc', now()))
            WHERE family_id = p_family_id
              AND revoked_at IS NULL;

            GET DIAGNOSTICS revoked_count = ROW_COUNT;
        END;
        $$;
        """
    )


def downgrade() -> None:
    # Drop Stored Procedures
    op.execute("DROP PROCEDURE IF EXISTS public.sp_revoke_session_family(uuid, timestamptz);")
    op.execute("DROP PROCEDURE IF EXISTS public.sp_revoke_user_sessions(uuid, timestamptz);")

    # Drop Functions
    op.execute(
        "DROP FUNCTION IF EXISTS public.fn_upsert_monitoring_coverage("
        "uuid, uuid, uuid, character varying, character varying, "
        "boolean, boolean, boolean, boolean, boolean, text);"
    )
    op.execute("DROP FUNCTION IF EXISTS public.fn_get_system_coverage_summary(uuid);")
    op.execute("DROP FUNCTION IF EXISTS public.fn_find_existing_event_fingerprints(uuid, text[]);")
    op.execute("DROP FUNCTION IF EXISTS public.fn_get_system_chain_head(uuid, boolean);")
    op.execute("DROP FUNCTION IF EXISTS public.fn_check_user_client_access(uuid, uuid);")
    op.execute("DROP FUNCTION IF EXISTS public.fn_get_user_roles_permissions(uuid);")

    # Drop Indexes
    op.execute("DROP INDEX IF EXISTS public.ix_report_versions_report_id;")
    op.execute("DROP INDEX IF EXISTS public.ix_finding_status_history_finding_id;")
    op.execute("DROP INDEX IF EXISTS public.ix_finding_comments_finding_id;")
    op.execute("DROP INDEX IF EXISTS public.ix_anomaly_detections_system_rule_created;")
    op.execute("DROP INDEX IF EXISTS public.ix_alerts_system_dedup_open_partial;")
    op.execute("DROP INDEX IF EXISTS public.ix_refresh_sessions_user_active_partial;")
    op.execute("DROP INDEX IF EXISTS public.ix_legal_holds_client_active_partial;")
    op.execute("DROP INDEX IF EXISTS public.ix_audit_events_client_occurred;")
    op.execute("DROP INDEX IF EXISTS public.ix_audit_events_system_source_occurred;")
    op.execute("DROP INDEX IF EXISTS public.ix_audit_events_system_seq_desc;")
