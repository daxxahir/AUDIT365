--
-- PostgreSQL database dump
--

\restrict SEdTaaWpx2EazHp6SBCxV3WQOtmvCzUPZOfY6TCgomd8gHATxZysmkb7iSbNZEC

-- Dumped from database version 16.16 (Ubuntu 16.16-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.16 (Ubuntu 16.16-0ubuntu0.24.04.1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: fn_check_user_client_access(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_check_user_client_access(p_user_id uuid, p_client_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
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


--
-- Name: fn_find_existing_event_fingerprints(uuid, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_find_existing_event_fingerprints(p_system_id uuid, p_fingerprints text[]) RETURNS TABLE(event_fingerprint character varying, event_id uuid)
    LANGUAGE sql STABLE
    AS $$
            SELECT ae.event_fingerprint, ae.id
            FROM public.audit_events ae
            WHERE ae.system_id = p_system_id
              AND ae.event_fingerprint = ANY(p_fingerprints);
        $$;


--
-- Name: fn_get_system_chain_head(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_get_system_chain_head(p_system_id uuid, p_acquire_lock boolean DEFAULT true) RETURNS TABLE(head_sequence bigint, head_hash character varying)
    LANGUAGE plpgsql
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


--
-- Name: fn_get_system_coverage_summary(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_get_system_coverage_summary(p_system_id uuid) RETURNS TABLE(total_capabilities bigint, verified_capabilities bigint, event_count bigint)
    LANGUAGE sql STABLE
    AS $$
            SELECT
                (SELECT count(*) FROM public.monitoring_coverage mc WHERE mc.system_id = p_system_id) AS total_capabilities,
                (SELECT count(*) FROM public.monitoring_coverage mc WHERE mc.system_id = p_system_id AND mc.verified IS TRUE) AS verified_capabilities,
                (SELECT count(*) FROM public.audit_events ae WHERE ae.system_id = p_system_id) AS event_count;
        $$;


--
-- Name: fn_get_user_roles_permissions(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_get_user_roles_permissions(p_user_id uuid) RETURNS TABLE(role_name character varying, permission_code character varying)
    LANGUAGE sql STABLE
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


--
-- Name: fn_upsert_monitoring_coverage(uuid, uuid, uuid, character varying, character varying, boolean, boolean, boolean, boolean, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_upsert_monitoring_coverage(p_client_id uuid, p_engagement_id uuid, p_system_id uuid, p_capability_key character varying, p_state character varying, p_supported boolean, p_authorized boolean, p_configured boolean, p_active boolean, p_verified boolean, p_gap_reason text) RETURNS TABLE(id uuid, capability_key character varying, state character varying)
    LANGUAGE plpgsql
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


--
-- Name: sp_revoke_session_family(uuid, timestamp with time zone); Type: PROCEDURE; Schema: public; Owner: -
--

CREATE PROCEDURE public.sp_revoke_session_family(IN p_family_id uuid, IN p_revoked_at timestamp with time zone, OUT revoked_count integer)
    LANGUAGE plpgsql
    AS $$
        BEGIN
            UPDATE public.refresh_sessions
            SET revoked_at = COALESCE(p_revoked_at, timezone('utc', now()))
            WHERE family_id = p_family_id
              AND revoked_at IS NULL;

            GET DIAGNOSTICS revoked_count = ROW_COUNT;
        END;
        $$;


--
-- Name: sp_revoke_user_sessions(uuid, timestamp with time zone); Type: PROCEDURE; Schema: public; Owner: -
--

CREATE PROCEDURE public.sp_revoke_user_sessions(IN p_user_id uuid, IN p_revoked_at timestamp with time zone, OUT revoked_count integer)
    LANGUAGE plpgsql
    AS $$
        BEGIN
            UPDATE public.refresh_sessions
            SET revoked_at = COALESCE(p_revoked_at, timezone('utc', now()))
            WHERE user_id = p_user_id
              AND revoked_at IS NULL;

            GET DIAGNOSTICS revoked_count = ROW_COUNT;
        END;
        $$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: agent_registrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_registrations (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    system_id uuid NOT NULL,
    os_type character varying(32) NOT NULL,
    hostname character varying(255) NOT NULL,
    agent_version character varying(32) DEFAULT '0.1.0'::character varying NOT NULL,
    status character varying(32) DEFAULT 'active'::character varying NOT NULL,
    token_hash character varying(64) NOT NULL,
    capabilities jsonb DEFAULT '[]'::jsonb NOT NULL,
    last_heartbeat_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: ai_provider_configurations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_provider_configurations (
    id uuid NOT NULL,
    name character varying(120) NOT NULL,
    provider_type character varying(64) NOT NULL,
    model_name character varying(120) NOT NULL,
    endpoint_url character varying(512),
    allowlisted boolean DEFAULT true NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: ai_usage_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_usage_records (
    id uuid NOT NULL,
    user_id uuid,
    client_id uuid,
    system_id uuid,
    query_text text NOT NULL,
    answer_text text NOT NULL,
    citations jsonb DEFAULT '{}'::jsonb NOT NULL,
    model_name character varying(120) NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: alembic_version; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alembic_version (
    version_num character varying(32) NOT NULL
);


--
-- Name: alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alerts (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    system_id uuid NOT NULL,
    rule_code character varying(64) NOT NULL,
    severity character varying(32) DEFAULT 'high'::character varying NOT NULL,
    title character varying(255) NOT NULL,
    dedup_key character varying(128) NOT NULL,
    status character varying(32) DEFAULT 'open'::character varying NOT NULL,
    related_event_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    acknowledged_by_id uuid,
    acknowledged_at timestamp with time zone
);


--
-- Name: anomaly_detections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.anomaly_detections (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    system_id uuid NOT NULL,
    rule_code character varying(64) NOT NULL,
    score double precision NOT NULL,
    risk_level character varying(32) NOT NULL,
    explanation text NOT NULL,
    related_event_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    feedback_status character varying(32) DEFAULT 'unreviewed'::character varying NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT ck_anomaly_detections_score_range CHECK (((score >= (0.0)::double precision) AND (score <= (1.0)::double precision)))
);


--
-- Name: audit_access_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_access_logs (
    id uuid NOT NULL,
    user_id uuid,
    actor_email character varying(255),
    action character varying(120) NOT NULL,
    resource_type character varying(100),
    resource_id character varying(120),
    status character varying(32) NOT NULL,
    ip_address character varying(64),
    user_agent character varying(512),
    request_id character varying(64),
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: audit_engagements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_engagements (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    authorization_id uuid,
    engagement_type character varying(64) DEFAULT 'continuous'::character varying NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    status character varying(32) DEFAULT 'draft'::character varying NOT NULL,
    retention_days integer DEFAULT 365 NOT NULL,
    created_by_id uuid,
    approved_by_id uuid,
    approved_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT ck_audit_engagements_retention_positive CHECK ((retention_days > 0))
);


--
-- Name: audit_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_events (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    system_id uuid NOT NULL,
    connector_id uuid,
    event_type character varying(120) NOT NULL,
    event_category character varying(64) NOT NULL,
    event_source character varying(120) NOT NULL,
    actor_id character varying(255),
    actor_name character varying(255),
    actor_type character varying(64) DEFAULT 'unknown'::character varying NOT NULL,
    source_ip character varying(64),
    session_id character varying(128),
    component_type character varying(120),
    component_name character varying(255),
    module character varying(120),
    record_id character varying(255),
    field_name character varying(255),
    property_name character varying(255),
    old_value jsonb,
    new_value jsonb,
    source_method character varying(120),
    detection_method character varying(120) DEFAULT 'connector_ingest'::character varying NOT NULL,
    change_operation_id character varying(128),
    correlation_id character varying(128),
    correlation_confidence character varying(32) DEFAULT 'confirmed'::character varying NOT NULL,
    source_event_id character varying(255),
    event_fingerprint character varying(64) NOT NULL,
    occurred_at timestamp with time zone,
    observed_at timestamp with time zone NOT NULL,
    event_status character varying(32) DEFAULT 'recorded'::character varying NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    sequence_no bigint NOT NULL,
    previous_integrity_hash character varying(64) NOT NULL,
    integrity_hash character varying(64) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT ck_audit_events_sequence_positive CHECK ((sequence_no >= 1))
);


--
-- Name: audit_findings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_findings (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    system_id uuid NOT NULL,
    title character varying(255) NOT NULL,
    description text NOT NULL,
    category character varying(64) NOT NULL,
    severity character varying(32) NOT NULL,
    confidence character varying(32) DEFAULT 'high'::character varying NOT NULL,
    status character varying(32) DEFAULT 'open'::character varying NOT NULL,
    related_event_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    evidence_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    affected_components jsonb DEFAULT '[]'::jsonb NOT NULL,
    root_cause text,
    recommendation text,
    assigned_auditor_id uuid,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT ck_audit_findings_severity_valid CHECK (((severity)::text = ANY ((ARRAY['critical'::character varying, 'high'::character varying, 'medium'::character varying, 'low'::character varying, 'informational'::character varying])::text[])))
);


--
-- Name: audit_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_reports (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    report_type character varying(64) NOT NULL,
    title character varying(255) NOT NULL,
    created_by_id uuid,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: backup_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.backup_records (
    id uuid NOT NULL,
    backup_type character varying(64) NOT NULL,
    storage_path character varying(512) NOT NULL,
    sha256_hash character varying(64) NOT NULL,
    size_bytes bigint DEFAULT '0'::bigint NOT NULL,
    verified boolean DEFAULT false NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: client_authorizations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_authorizations (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    authorization_type character varying(64) NOT NULL,
    title character varying(255) NOT NULL,
    authorized_by_name character varying(255) NOT NULL,
    authorized_by_email character varying(255),
    permitted_access_level character varying(32) DEFAULT 'read_only'::character varying NOT NULL,
    status character varying(32) DEFAULT 'uploaded'::character varying NOT NULL,
    document_hash character varying(64) NOT NULL,
    storage_ref character varying(512) NOT NULL,
    valid_from timestamp with time zone,
    expires_at timestamp with time zone,
    approved_by_id uuid,
    approved_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revocation_reason text,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: client_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_contacts (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    contact_type character varying(32) DEFAULT 'primary'::character varying NOT NULL,
    full_name character varying(255) NOT NULL,
    title character varying(120),
    email character varying(255),
    phone character varying(64),
    is_primary boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: clients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.clients (
    id uuid NOT NULL,
    client_code character varying(64) NOT NULL,
    company_name character varying(255) NOT NULL,
    legal_name character varying(255),
    industry character varying(120),
    business_type character varying(120),
    registration_number character varying(120),
    website character varying(255),
    email character varying(255),
    phone character varying(64),
    address text,
    country character varying(100),
    state character varying(100),
    city character varying(100),
    description text,
    internal_notes text,
    status character varying(32) DEFAULT 'prospect'::character varying NOT NULL,
    risk_classification character varying(32) DEFAULT 'medium'::character varying NOT NULL,
    account_manager_id uuid,
    created_by_id uuid,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    archived_at timestamp with time zone
);


--
-- Name: collection_checkpoints; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collection_checkpoints (
    id uuid NOT NULL,
    system_id uuid NOT NULL,
    connector_id uuid,
    checkpoint_type character varying(64) NOT NULL,
    cursor_value character varying(512),
    source_timestamp timestamp with time zone,
    sequence_no bigint,
    binlog_file character varying(255),
    binlog_pos bigint,
    gtid character varying(255),
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone NOT NULL
);


--
-- Name: collection_errors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collection_errors (
    id uuid NOT NULL,
    system_id uuid NOT NULL,
    connector_id uuid,
    error_code character varying(64) NOT NULL,
    error_message text NOT NULL,
    recoverable boolean DEFAULT true NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    resolved_at timestamp with time zone
);


--
-- Name: configuration_comparisons; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.configuration_comparisons (
    id uuid NOT NULL,
    system_id uuid NOT NULL,
    from_snapshot_id uuid NOT NULL,
    to_snapshot_id uuid NOT NULL,
    change_operation_id character varying(128) NOT NULL,
    diff_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: configuration_diffs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.configuration_diffs (
    id uuid NOT NULL,
    comparison_id uuid NOT NULL,
    component_key character varying(255) NOT NULL,
    component_type character varying(64) NOT NULL,
    component_name character varying(255) NOT NULL,
    diff_type character varying(32) NOT NULL,
    property_name character varying(255),
    old_value jsonb,
    new_value jsonb,
    attribution_status character varying(32) DEFAULT 'unknown'::character varying NOT NULL,
    actor_name character varying(255),
    occurred_at timestamp with time zone
);


--
-- Name: configuration_snapshot_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.configuration_snapshot_items (
    id uuid NOT NULL,
    snapshot_id uuid NOT NULL,
    component_key character varying(255) NOT NULL,
    component_type character varying(64) NOT NULL,
    component_name character varying(255) NOT NULL,
    parent_component character varying(255),
    properties jsonb DEFAULT '{}'::jsonb NOT NULL,
    metadata_schema_version character varying(32) DEFAULT '1.0'::character varying NOT NULL,
    source_modified_at character varying(64),
    discovered_at timestamp with time zone NOT NULL
);


--
-- Name: configuration_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.configuration_snapshots (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    system_id uuid NOT NULL,
    snapshot_type character varying(32) DEFAULT 'manual'::character varying NOT NULL,
    completeness character varying(32) DEFAULT 'complete'::character varying NOT NULL,
    included_categories jsonb DEFAULT '[]'::jsonb NOT NULL,
    failed_categories jsonb DEFAULT '[]'::jsonb NOT NULL,
    component_count integer DEFAULT 0 NOT NULL,
    property_count integer DEFAULT 0 NOT NULL,
    source_version character varying(64),
    integrity_hash character varying(64) NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: connected_systems; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.connected_systems (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    system_type character varying(64) NOT NULL,
    hosting_model character varying(64) DEFAULT 'cloud'::character varying NOT NULL,
    description text,
    status character varying(32) DEFAULT 'registered'::character varying NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL
);


--
-- Name: connector_capabilities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.connector_capabilities (
    id uuid NOT NULL,
    connector_id uuid NOT NULL,
    capability_key character varying(120) NOT NULL,
    supported boolean DEFAULT false NOT NULL,
    authorized boolean DEFAULT false NOT NULL,
    configured boolean DEFAULT false NOT NULL,
    active boolean DEFAULT false NOT NULL,
    verified boolean DEFAULT false NOT NULL,
    limitation_note text
);


--
-- Name: connector_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.connector_credentials (
    id uuid NOT NULL,
    connector_id uuid NOT NULL,
    credential_type character varying(64) NOT NULL,
    encrypted_secret text NOT NULL,
    key_fingerprint character varying(64) NOT NULL,
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: connectors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.connectors (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    system_id uuid NOT NULL,
    environment_id uuid,
    connector_type character varying(64) NOT NULL,
    name character varying(255) NOT NULL,
    status character varying(32) DEFAULT 'configured'::character varying NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL
);


--
-- Name: discovered_objects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discovered_objects (
    id uuid NOT NULL,
    job_id uuid NOT NULL,
    system_id uuid NOT NULL,
    object_type character varying(64) NOT NULL,
    object_key character varying(255) NOT NULL,
    name character varying(255) NOT NULL,
    parent_key character varying(255),
    properties jsonb DEFAULT '{}'::jsonb NOT NULL,
    source_modified_at character varying(64),
    discovered_at timestamp with time zone NOT NULL
);


--
-- Name: discovery_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discovery_jobs (
    id uuid NOT NULL,
    system_id uuid NOT NULL,
    connector_id uuid,
    status character varying(32) DEFAULT 'completed'::character varying NOT NULL,
    completeness character varying(32) DEFAULT 'complete'::character varying NOT NULL,
    object_count integer DEFAULT 0 NOT NULL,
    limitations jsonb DEFAULT '[]'::jsonb NOT NULL,
    started_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone
);


--
-- Name: engagement_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.engagement_assignments (
    id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role_in_engagement character varying(64) DEFAULT 'auditor'::character varying NOT NULL,
    assigned_at timestamp with time zone NOT NULL
);


--
-- Name: engagement_scopes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.engagement_scopes (
    id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    scope_category character varying(64) NOT NULL,
    access_level character varying(32) DEFAULT 'read_only'::character varying NOT NULL,
    permitted_operations jsonb DEFAULT '[]'::jsonb NOT NULL,
    collection_methods jsonb DEFAULT '[]'::jsonb NOT NULL,
    notes text,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: evidence_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.evidence_files (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    system_id uuid NOT NULL,
    evidence_type character varying(64) NOT NULL,
    title character varying(255) NOT NULL,
    source character varying(120) NOT NULL,
    related_event_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    storage_ref character varying(512) NOT NULL,
    sha256_hash character varying(64) NOT NULL,
    encryption_algorithm character varying(64) DEFAULT 'AES-256-GCM'::character varying NOT NULL,
    verification_status character varying(32) DEFAULT 'verified'::character varying NOT NULL,
    legal_hold boolean DEFAULT false NOT NULL,
    collected_at timestamp with time zone NOT NULL
);


--
-- Name: finding_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.finding_comments (
    id uuid NOT NULL,
    finding_id uuid NOT NULL,
    author_id uuid,
    visibility character varying(32) DEFAULT 'internal'::character varying NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: finding_status_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.finding_status_history (
    id uuid NOT NULL,
    finding_id uuid NOT NULL,
    from_status character varying(32),
    to_status character varying(32) NOT NULL,
    changed_by_id uuid,
    note text,
    changed_at timestamp with time zone NOT NULL
);


--
-- Name: internal_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.internal_users (
    id uuid NOT NULL,
    email character varying(255) NOT NULL,
    display_name character varying(255) NOT NULL,
    password_hash text NOT NULL,
    status character varying(32) DEFAULT 'active'::character varying NOT NULL,
    failed_login_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    must_change_password boolean DEFAULT false NOT NULL,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL
);


--
-- Name: investigations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.investigations (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    system_id uuid NOT NULL,
    finding_id uuid,
    title character varying(255) NOT NULL,
    status character varying(32) DEFAULT 'open'::character varying NOT NULL,
    investigator_id uuid,
    root_cause text,
    notes text,
    created_at timestamp with time zone NOT NULL,
    closed_at timestamp with time zone
);


--
-- Name: legal_holds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legal_holds (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid,
    reason text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_by_id uuid,
    created_at timestamp with time zone NOT NULL,
    released_at timestamp with time zone
);


--
-- Name: monitoring_coverage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.monitoring_coverage (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    system_id uuid NOT NULL,
    capability_key character varying(120) NOT NULL,
    state character varying(32) DEFAULT 'configured'::character varying NOT NULL,
    supported boolean DEFAULT false NOT NULL,
    authorized boolean DEFAULT false NOT NULL,
    configured boolean DEFAULT false NOT NULL,
    active boolean DEFAULT false NOT NULL,
    verified boolean DEFAULT false NOT NULL,
    last_success_at timestamp with time zone,
    gap_reason text,
    updated_at timestamp with time zone NOT NULL
);


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    alert_id uuid,
    system_id uuid,
    category character varying(64) DEFAULT 'suspicious_activity'::character varying NOT NULL,
    severity character varying(32) DEFAULT 'high'::character varying NOT NULL,
    title character varying(255) NOT NULL,
    message text NOT NULL,
    link_url character varying(512),
    metadata_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_read boolean DEFAULT false NOT NULL,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.permissions (
    id uuid NOT NULL,
    code character varying(120) NOT NULL,
    module character varying(64) NOT NULL,
    description text
);


--
-- Name: refresh_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.refresh_sessions (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    token_hash character varying(64) NOT NULL,
    family_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    replaced_by_session_id uuid,
    user_agent character varying(512),
    ip_address character varying(64),
    created_at timestamp with time zone NOT NULL
);


--
-- Name: report_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.report_runs (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    schedule_id uuid,
    template_id uuid NOT NULL,
    template_version integer DEFAULT 1 NOT NULL,
    report_type character varying(32) DEFAULT 'monthly'::character varying NOT NULL,
    title character varying(255) NOT NULL,
    period_start timestamp with time zone NOT NULL,
    period_end timestamp with time zone NOT NULL,
    idempotency_key character varying(128) NOT NULL,
    status character varying(32) DEFAULT 'completed'::character varying NOT NULL,
    rendered_html text,
    snapshot_data jsonb DEFAULT '{}'::jsonb NOT NULL,
    error_message text,
    generated_by_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone
);


--
-- Name: report_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.report_schedules (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    template_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    frequency character varying(32) DEFAULT 'monthly'::character varying NOT NULL,
    timezone character varying(64) DEFAULT 'UTC'::character varying NOT NULL,
    included_system_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    output_format character varying(16) DEFAULT 'html'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    next_run_at timestamp with time zone NOT NULL,
    last_run_at timestamp with time zone,
    created_by_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: report_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.report_templates (
    id uuid NOT NULL,
    client_id uuid,
    name character varying(200) NOT NULL,
    description text,
    report_type character varying(32) DEFAULT 'monthly'::character varying NOT NULL,
    html_template text NOT NULL,
    selected_fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    selected_sections jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_by_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: report_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.report_versions (
    id uuid NOT NULL,
    report_id uuid NOT NULL,
    version_number integer NOT NULL,
    status character varying(32) DEFAULT 'draft'::character varying NOT NULL,
    content jsonb DEFAULT '{}'::jsonb NOT NULL,
    approved_by_id uuid,
    approved_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: retention_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retention_policies (
    id uuid NOT NULL,
    client_id uuid NOT NULL,
    engagement_id uuid,
    event_retention_days integer DEFAULT 365 NOT NULL,
    evidence_retention_days integer DEFAULT 730 NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT ck_retention_policies_days_min CHECK (((event_retention_days >= 30) AND (evidence_retention_days >= 30)))
);


--
-- Name: role_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.role_permissions (
    id uuid NOT NULL,
    role_id uuid NOT NULL,
    permission_id uuid NOT NULL
);


--
-- Name: roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.roles (
    id uuid NOT NULL,
    name character varying(100) NOT NULL,
    description text,
    is_system boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: signed_integrity_checkpoints; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.signed_integrity_checkpoints (
    id uuid NOT NULL,
    system_id uuid NOT NULL,
    sequence_no bigint NOT NULL,
    head_hash character varying(64) NOT NULL,
    signature character varying(128) NOT NULL,
    signing_key_id character varying(64) NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: system_environments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_environments (
    id uuid NOT NULL,
    system_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    environment_type character varying(32) DEFAULT 'production'::character varying NOT NULL,
    base_url character varying(512),
    notes text,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_roles (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    role_id uuid NOT NULL,
    assigned_at timestamp with time zone NOT NULL
);


--
-- Name: agent_registrations agent_registrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_registrations
    ADD CONSTRAINT agent_registrations_pkey PRIMARY KEY (id);


--
-- Name: ai_provider_configurations ai_provider_configurations_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_provider_configurations
    ADD CONSTRAINT ai_provider_configurations_name_key UNIQUE (name);


--
-- Name: ai_provider_configurations ai_provider_configurations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_provider_configurations
    ADD CONSTRAINT ai_provider_configurations_pkey PRIMARY KEY (id);


--
-- Name: ai_usage_records ai_usage_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_records
    ADD CONSTRAINT ai_usage_records_pkey PRIMARY KEY (id);


--
-- Name: alembic_version alembic_version_pkc; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alembic_version
    ADD CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num);


--
-- Name: alerts alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_pkey PRIMARY KEY (id);


--
-- Name: anomaly_detections anomaly_detections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anomaly_detections
    ADD CONSTRAINT anomaly_detections_pkey PRIMARY KEY (id);


--
-- Name: audit_access_logs audit_access_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_access_logs
    ADD CONSTRAINT audit_access_logs_pkey PRIMARY KEY (id);


--
-- Name: audit_engagements audit_engagements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_engagements
    ADD CONSTRAINT audit_engagements_pkey PRIMARY KEY (id);


--
-- Name: audit_events audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_pkey PRIMARY KEY (id);


--
-- Name: audit_findings audit_findings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_findings
    ADD CONSTRAINT audit_findings_pkey PRIMARY KEY (id);


--
-- Name: audit_reports audit_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_reports
    ADD CONSTRAINT audit_reports_pkey PRIMARY KEY (id);


--
-- Name: backup_records backup_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.backup_records
    ADD CONSTRAINT backup_records_pkey PRIMARY KEY (id);


--
-- Name: client_authorizations client_authorizations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_authorizations
    ADD CONSTRAINT client_authorizations_pkey PRIMARY KEY (id);


--
-- Name: client_contacts client_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_contacts
    ADD CONSTRAINT client_contacts_pkey PRIMARY KEY (id);


--
-- Name: clients clients_client_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_client_code_key UNIQUE (client_code);


--
-- Name: clients clients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_pkey PRIMARY KEY (id);


--
-- Name: collection_checkpoints collection_checkpoints_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_checkpoints
    ADD CONSTRAINT collection_checkpoints_pkey PRIMARY KEY (id);


--
-- Name: collection_errors collection_errors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_errors
    ADD CONSTRAINT collection_errors_pkey PRIMARY KEY (id);


--
-- Name: configuration_comparisons configuration_comparisons_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_comparisons
    ADD CONSTRAINT configuration_comparisons_pkey PRIMARY KEY (id);


--
-- Name: configuration_diffs configuration_diffs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_diffs
    ADD CONSTRAINT configuration_diffs_pkey PRIMARY KEY (id);


--
-- Name: configuration_snapshot_items configuration_snapshot_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_snapshot_items
    ADD CONSTRAINT configuration_snapshot_items_pkey PRIMARY KEY (id);


--
-- Name: configuration_snapshots configuration_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_snapshots
    ADD CONSTRAINT configuration_snapshots_pkey PRIMARY KEY (id);


--
-- Name: connected_systems connected_systems_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connected_systems
    ADD CONSTRAINT connected_systems_pkey PRIMARY KEY (id);


--
-- Name: connector_capabilities connector_capabilities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connector_capabilities
    ADD CONSTRAINT connector_capabilities_pkey PRIMARY KEY (id);


--
-- Name: connector_credentials connector_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connector_credentials
    ADD CONSTRAINT connector_credentials_pkey PRIMARY KEY (id);


--
-- Name: connectors connectors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connectors
    ADD CONSTRAINT connectors_pkey PRIMARY KEY (id);


--
-- Name: discovered_objects discovered_objects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discovered_objects
    ADD CONSTRAINT discovered_objects_pkey PRIMARY KEY (id);


--
-- Name: discovery_jobs discovery_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discovery_jobs
    ADD CONSTRAINT discovery_jobs_pkey PRIMARY KEY (id);


--
-- Name: engagement_assignments engagement_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.engagement_assignments
    ADD CONSTRAINT engagement_assignments_pkey PRIMARY KEY (id);


--
-- Name: engagement_scopes engagement_scopes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.engagement_scopes
    ADD CONSTRAINT engagement_scopes_pkey PRIMARY KEY (id);


--
-- Name: evidence_files evidence_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evidence_files
    ADD CONSTRAINT evidence_files_pkey PRIMARY KEY (id);


--
-- Name: finding_comments finding_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finding_comments
    ADD CONSTRAINT finding_comments_pkey PRIMARY KEY (id);


--
-- Name: finding_status_history finding_status_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finding_status_history
    ADD CONSTRAINT finding_status_history_pkey PRIMARY KEY (id);


--
-- Name: internal_users internal_users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.internal_users
    ADD CONSTRAINT internal_users_email_key UNIQUE (email);


--
-- Name: internal_users internal_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.internal_users
    ADD CONSTRAINT internal_users_pkey PRIMARY KEY (id);


--
-- Name: investigations investigations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.investigations
    ADD CONSTRAINT investigations_pkey PRIMARY KEY (id);


--
-- Name: legal_holds legal_holds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legal_holds
    ADD CONSTRAINT legal_holds_pkey PRIMARY KEY (id);


--
-- Name: monitoring_coverage monitoring_coverage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.monitoring_coverage
    ADD CONSTRAINT monitoring_coverage_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: permissions permissions_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT permissions_code_key UNIQUE (code);


--
-- Name: permissions permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT permissions_pkey PRIMARY KEY (id);


--
-- Name: refresh_sessions refresh_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refresh_sessions
    ADD CONSTRAINT refresh_sessions_pkey PRIMARY KEY (id);


--
-- Name: refresh_sessions refresh_sessions_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refresh_sessions
    ADD CONSTRAINT refresh_sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: report_runs report_runs_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_runs
    ADD CONSTRAINT report_runs_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: report_runs report_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_runs
    ADD CONSTRAINT report_runs_pkey PRIMARY KEY (id);


--
-- Name: report_schedules report_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_schedules
    ADD CONSTRAINT report_schedules_pkey PRIMARY KEY (id);


--
-- Name: report_templates report_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_templates
    ADD CONSTRAINT report_templates_pkey PRIMARY KEY (id);


--
-- Name: report_versions report_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_versions
    ADD CONSTRAINT report_versions_pkey PRIMARY KEY (id);


--
-- Name: retention_policies retention_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retention_policies
    ADD CONSTRAINT retention_policies_pkey PRIMARY KEY (id);


--
-- Name: role_permissions role_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (id);


--
-- Name: roles roles_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_name_key UNIQUE (name);


--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


--
-- Name: signed_integrity_checkpoints signed_integrity_checkpoints_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signed_integrity_checkpoints
    ADD CONSTRAINT signed_integrity_checkpoints_pkey PRIMARY KEY (id);


--
-- Name: system_environments system_environments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_environments
    ADD CONSTRAINT system_environments_pkey PRIMARY KEY (id);


--
-- Name: collection_checkpoints uq_collection_checkpoint; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_checkpoints
    ADD CONSTRAINT uq_collection_checkpoint UNIQUE (system_id, connector_id, checkpoint_type);


--
-- Name: engagement_assignments uq_engagement_user; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.engagement_assignments
    ADD CONSTRAINT uq_engagement_user UNIQUE (engagement_id, user_id);


--
-- Name: role_permissions uq_role_permission; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT uq_role_permission UNIQUE (role_id, permission_id);


--
-- Name: monitoring_coverage uq_system_capability_coverage; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.monitoring_coverage
    ADD CONSTRAINT uq_system_capability_coverage UNIQUE (system_id, capability_key);


--
-- Name: audit_events uq_system_event_fingerprint; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT uq_system_event_fingerprint UNIQUE (system_id, event_fingerprint);


--
-- Name: user_roles uq_user_role; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT uq_user_role UNIQUE (user_id, role_id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);


--
-- Name: ix_agent_registrations_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_agent_registrations_system_id ON public.agent_registrations USING btree (system_id);


--
-- Name: ix_alerts_system_dedup_open_partial; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_alerts_system_dedup_open_partial ON public.alerts USING btree (system_id, dedup_key) WHERE ((status)::text = 'open'::text);


--
-- Name: ix_anomaly_detections_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_anomaly_detections_system_id ON public.anomaly_detections USING btree (system_id);


--
-- Name: ix_anomaly_detections_system_rule_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_anomaly_detections_system_rule_created ON public.anomaly_detections USING btree (system_id, rule_code, created_at DESC);


--
-- Name: ix_audit_access_logs_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_access_logs_action ON public.audit_access_logs USING btree (action);


--
-- Name: ix_audit_access_logs_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_access_logs_created_at ON public.audit_access_logs USING btree (created_at);


--
-- Name: ix_audit_access_logs_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_access_logs_user_id ON public.audit_access_logs USING btree (user_id);


--
-- Name: ix_audit_engagements_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_engagements_client_id ON public.audit_engagements USING btree (client_id);


--
-- Name: ix_audit_engagements_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_engagements_status ON public.audit_engagements USING btree (status);


--
-- Name: ix_audit_events_actor_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_actor_id ON public.audit_events USING btree (actor_id);


--
-- Name: ix_audit_events_change_operation_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_change_operation_id ON public.audit_events USING btree (change_operation_id);


--
-- Name: ix_audit_events_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_client_id ON public.audit_events USING btree (client_id);


--
-- Name: ix_audit_events_client_occurred; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_client_occurred ON public.audit_events USING btree (client_id, occurred_at DESC);


--
-- Name: ix_audit_events_component_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_component_name ON public.audit_events USING btree (component_name);


--
-- Name: ix_audit_events_connector_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_connector_id ON public.audit_events USING btree (connector_id);


--
-- Name: ix_audit_events_correlation_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_correlation_id ON public.audit_events USING btree (correlation_id);


--
-- Name: ix_audit_events_engagement_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_engagement_id ON public.audit_events USING btree (engagement_id);


--
-- Name: ix_audit_events_event_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_event_category ON public.audit_events USING btree (event_category);


--
-- Name: ix_audit_events_observed_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_observed_at ON public.audit_events USING btree (observed_at);


--
-- Name: ix_audit_events_occurred_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_occurred_at ON public.audit_events USING btree (occurred_at);


--
-- Name: ix_audit_events_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_system_id ON public.audit_events USING btree (system_id);


--
-- Name: ix_audit_events_system_seq_desc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_system_seq_desc ON public.audit_events USING btree (system_id, sequence_no DESC);


--
-- Name: ix_audit_events_system_source_occurred; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_events_system_source_occurred ON public.audit_events USING btree (system_id, event_source, occurred_at DESC);


--
-- Name: ix_audit_findings_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_findings_system_id ON public.audit_findings USING btree (system_id);


--
-- Name: ix_client_authorizations_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_client_authorizations_client_id ON public.client_authorizations USING btree (client_id);


--
-- Name: ix_client_authorizations_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_client_authorizations_status ON public.client_authorizations USING btree (status);


--
-- Name: ix_client_contacts_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_client_contacts_client_id ON public.client_contacts USING btree (client_id);


--
-- Name: ix_clients_client_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_clients_client_code ON public.clients USING btree (client_code);


--
-- Name: ix_clients_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_clients_status ON public.clients USING btree (status);


--
-- Name: ix_collection_checkpoints_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_collection_checkpoints_system_id ON public.collection_checkpoints USING btree (system_id);


--
-- Name: ix_collection_errors_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_collection_errors_system_id ON public.collection_errors USING btree (system_id);


--
-- Name: ix_configuration_comparisons_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_configuration_comparisons_system_id ON public.configuration_comparisons USING btree (system_id);


--
-- Name: ix_configuration_diffs_comparison_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_configuration_diffs_comparison_id ON public.configuration_diffs USING btree (comparison_id);


--
-- Name: ix_configuration_snapshot_items_snapshot_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_configuration_snapshot_items_snapshot_id ON public.configuration_snapshot_items USING btree (snapshot_id);


--
-- Name: ix_configuration_snapshots_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_configuration_snapshots_system_id ON public.configuration_snapshots USING btree (system_id);


--
-- Name: ix_connected_systems_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connected_systems_client_id ON public.connected_systems USING btree (client_id);


--
-- Name: ix_connected_systems_engagement_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connected_systems_engagement_id ON public.connected_systems USING btree (engagement_id);


--
-- Name: ix_connector_capabilities_connector_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connector_capabilities_connector_id ON public.connector_capabilities USING btree (connector_id);


--
-- Name: ix_connector_credentials_connector_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connector_credentials_connector_id ON public.connector_credentials USING btree (connector_id);


--
-- Name: ix_connectors_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connectors_client_id ON public.connectors USING btree (client_id);


--
-- Name: ix_connectors_connector_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connectors_connector_type ON public.connectors USING btree (connector_type);


--
-- Name: ix_connectors_engagement_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connectors_engagement_id ON public.connectors USING btree (engagement_id);


--
-- Name: ix_connectors_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connectors_system_id ON public.connectors USING btree (system_id);


--
-- Name: ix_discovered_objects_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_discovered_objects_job_id ON public.discovered_objects USING btree (job_id);


--
-- Name: ix_discovered_objects_object_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_discovered_objects_object_key ON public.discovered_objects USING btree (object_key);


--
-- Name: ix_discovered_objects_object_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_discovered_objects_object_type ON public.discovered_objects USING btree (object_type);


--
-- Name: ix_discovered_objects_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_discovered_objects_system_id ON public.discovered_objects USING btree (system_id);


--
-- Name: ix_discovery_jobs_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_discovery_jobs_system_id ON public.discovery_jobs USING btree (system_id);


--
-- Name: ix_engagement_assignments_engagement_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_engagement_assignments_engagement_id ON public.engagement_assignments USING btree (engagement_id);


--
-- Name: ix_engagement_assignments_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_engagement_assignments_user_id ON public.engagement_assignments USING btree (user_id);


--
-- Name: ix_engagement_scopes_engagement_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_engagement_scopes_engagement_id ON public.engagement_scopes USING btree (engagement_id);


--
-- Name: ix_evidence_files_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_evidence_files_system_id ON public.evidence_files USING btree (system_id);


--
-- Name: ix_finding_comments_finding_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_finding_comments_finding_id ON public.finding_comments USING btree (finding_id);


--
-- Name: ix_finding_status_history_finding_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_finding_status_history_finding_id ON public.finding_status_history USING btree (finding_id);


--
-- Name: ix_internal_users_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_internal_users_email ON public.internal_users USING btree (email);


--
-- Name: ix_legal_holds_client_active_partial; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_legal_holds_client_active_partial ON public.legal_holds USING btree (client_id) WHERE (active = true);


--
-- Name: ix_monitoring_coverage_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_monitoring_coverage_system_id ON public.monitoring_coverage USING btree (system_id);


--
-- Name: ix_notifications_alert_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_notifications_alert_id ON public.notifications USING btree (alert_id);


--
-- Name: ix_notifications_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_notifications_created_at ON public.notifications USING btree (created_at);


--
-- Name: ix_notifications_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_notifications_system_id ON public.notifications USING btree (system_id);


--
-- Name: ix_notifications_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_notifications_user_id ON public.notifications USING btree (user_id);


--
-- Name: ix_notifications_user_unread_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_notifications_user_unread_created ON public.notifications USING btree (user_id, is_read, created_at);


--
-- Name: ix_permissions_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_permissions_code ON public.permissions USING btree (code);


--
-- Name: ix_refresh_sessions_family_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_refresh_sessions_family_id ON public.refresh_sessions USING btree (family_id);


--
-- Name: ix_refresh_sessions_token_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_refresh_sessions_token_hash ON public.refresh_sessions USING btree (token_hash);


--
-- Name: ix_refresh_sessions_user_active_partial; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_refresh_sessions_user_active_partial ON public.refresh_sessions USING btree (user_id) WHERE (revoked_at IS NULL);


--
-- Name: ix_refresh_sessions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_refresh_sessions_user_id ON public.refresh_sessions USING btree (user_id);


--
-- Name: ix_report_runs_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_report_runs_client_id ON public.report_runs USING btree (client_id);


--
-- Name: ix_report_runs_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_report_runs_created_at ON public.report_runs USING btree (created_at);


--
-- Name: ix_report_schedules_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_report_schedules_client_id ON public.report_schedules USING btree (client_id);


--
-- Name: ix_report_schedules_next_run; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_report_schedules_next_run ON public.report_schedules USING btree (is_active, next_run_at);


--
-- Name: ix_report_templates_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_report_templates_client_id ON public.report_templates USING btree (client_id);


--
-- Name: ix_report_versions_report_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_report_versions_report_id ON public.report_versions USING btree (report_id);


--
-- Name: ix_role_permissions_permission_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_role_permissions_permission_id ON public.role_permissions USING btree (permission_id);


--
-- Name: ix_role_permissions_role_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_role_permissions_role_id ON public.role_permissions USING btree (role_id);


--
-- Name: ix_signed_integrity_checkpoints_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_signed_integrity_checkpoints_system_id ON public.signed_integrity_checkpoints USING btree (system_id);


--
-- Name: ix_system_environments_system_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_system_environments_system_id ON public.system_environments USING btree (system_id);


--
-- Name: ix_user_roles_role_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_roles_role_id ON public.user_roles USING btree (role_id);


--
-- Name: ix_user_roles_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_roles_user_id ON public.user_roles USING btree (user_id);


--
-- Name: agent_registrations agent_registrations_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_registrations
    ADD CONSTRAINT agent_registrations_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: agent_registrations agent_registrations_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_registrations
    ADD CONSTRAINT agent_registrations_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: agent_registrations agent_registrations_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_registrations
    ADD CONSTRAINT agent_registrations_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: ai_usage_records ai_usage_records_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_records
    ADD CONSTRAINT ai_usage_records_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE SET NULL;


--
-- Name: ai_usage_records ai_usage_records_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_records
    ADD CONSTRAINT ai_usage_records_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE SET NULL;


--
-- Name: ai_usage_records ai_usage_records_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_records
    ADD CONSTRAINT ai_usage_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: alerts alerts_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: alerts alerts_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: alerts alerts_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: anomaly_detections anomaly_detections_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anomaly_detections
    ADD CONSTRAINT anomaly_detections_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: anomaly_detections anomaly_detections_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anomaly_detections
    ADD CONSTRAINT anomaly_detections_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: anomaly_detections anomaly_detections_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anomaly_detections
    ADD CONSTRAINT anomaly_detections_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: audit_access_logs audit_access_logs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_access_logs
    ADD CONSTRAINT audit_access_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: audit_engagements audit_engagements_approved_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_engagements
    ADD CONSTRAINT audit_engagements_approved_by_id_fkey FOREIGN KEY (approved_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: audit_engagements audit_engagements_authorization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_engagements
    ADD CONSTRAINT audit_engagements_authorization_id_fkey FOREIGN KEY (authorization_id) REFERENCES public.client_authorizations(id) ON DELETE SET NULL;


--
-- Name: audit_engagements audit_engagements_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_engagements
    ADD CONSTRAINT audit_engagements_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: audit_engagements audit_engagements_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_engagements
    ADD CONSTRAINT audit_engagements_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: audit_events audit_events_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: audit_events audit_events_connector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE SET NULL;


--
-- Name: audit_events audit_events_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: audit_events audit_events_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: audit_findings audit_findings_assigned_auditor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_findings
    ADD CONSTRAINT audit_findings_assigned_auditor_id_fkey FOREIGN KEY (assigned_auditor_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: audit_findings audit_findings_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_findings
    ADD CONSTRAINT audit_findings_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: audit_findings audit_findings_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_findings
    ADD CONSTRAINT audit_findings_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: audit_findings audit_findings_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_findings
    ADD CONSTRAINT audit_findings_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: audit_reports audit_reports_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_reports
    ADD CONSTRAINT audit_reports_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: audit_reports audit_reports_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_reports
    ADD CONSTRAINT audit_reports_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: audit_reports audit_reports_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_reports
    ADD CONSTRAINT audit_reports_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: client_authorizations client_authorizations_approved_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_authorizations
    ADD CONSTRAINT client_authorizations_approved_by_id_fkey FOREIGN KEY (approved_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: client_authorizations client_authorizations_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_authorizations
    ADD CONSTRAINT client_authorizations_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: client_contacts client_contacts_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_contacts
    ADD CONSTRAINT client_contacts_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: clients clients_account_manager_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_account_manager_id_fkey FOREIGN KEY (account_manager_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: clients clients_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: collection_checkpoints collection_checkpoints_connector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_checkpoints
    ADD CONSTRAINT collection_checkpoints_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE CASCADE;


--
-- Name: collection_checkpoints collection_checkpoints_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_checkpoints
    ADD CONSTRAINT collection_checkpoints_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: collection_errors collection_errors_connector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_errors
    ADD CONSTRAINT collection_errors_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE SET NULL;


--
-- Name: collection_errors collection_errors_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_errors
    ADD CONSTRAINT collection_errors_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: configuration_comparisons configuration_comparisons_from_snapshot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_comparisons
    ADD CONSTRAINT configuration_comparisons_from_snapshot_id_fkey FOREIGN KEY (from_snapshot_id) REFERENCES public.configuration_snapshots(id) ON DELETE CASCADE;


--
-- Name: configuration_comparisons configuration_comparisons_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_comparisons
    ADD CONSTRAINT configuration_comparisons_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: configuration_comparisons configuration_comparisons_to_snapshot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_comparisons
    ADD CONSTRAINT configuration_comparisons_to_snapshot_id_fkey FOREIGN KEY (to_snapshot_id) REFERENCES public.configuration_snapshots(id) ON DELETE CASCADE;


--
-- Name: configuration_diffs configuration_diffs_comparison_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_diffs
    ADD CONSTRAINT configuration_diffs_comparison_id_fkey FOREIGN KEY (comparison_id) REFERENCES public.configuration_comparisons(id) ON DELETE CASCADE;


--
-- Name: configuration_snapshot_items configuration_snapshot_items_snapshot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_snapshot_items
    ADD CONSTRAINT configuration_snapshot_items_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES public.configuration_snapshots(id) ON DELETE CASCADE;


--
-- Name: configuration_snapshots configuration_snapshots_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_snapshots
    ADD CONSTRAINT configuration_snapshots_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: configuration_snapshots configuration_snapshots_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_snapshots
    ADD CONSTRAINT configuration_snapshots_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: configuration_snapshots configuration_snapshots_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.configuration_snapshots
    ADD CONSTRAINT configuration_snapshots_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: connected_systems connected_systems_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connected_systems
    ADD CONSTRAINT connected_systems_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: connected_systems connected_systems_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connected_systems
    ADD CONSTRAINT connected_systems_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: connector_capabilities connector_capabilities_connector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connector_capabilities
    ADD CONSTRAINT connector_capabilities_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE CASCADE;


--
-- Name: connector_credentials connector_credentials_connector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connector_credentials
    ADD CONSTRAINT connector_credentials_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE CASCADE;


--
-- Name: connectors connectors_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connectors
    ADD CONSTRAINT connectors_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: connectors connectors_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connectors
    ADD CONSTRAINT connectors_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: connectors connectors_environment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connectors
    ADD CONSTRAINT connectors_environment_id_fkey FOREIGN KEY (environment_id) REFERENCES public.system_environments(id) ON DELETE SET NULL;


--
-- Name: connectors connectors_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connectors
    ADD CONSTRAINT connectors_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: discovered_objects discovered_objects_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discovered_objects
    ADD CONSTRAINT discovered_objects_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.discovery_jobs(id) ON DELETE CASCADE;


--
-- Name: discovered_objects discovered_objects_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discovered_objects
    ADD CONSTRAINT discovered_objects_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: discovery_jobs discovery_jobs_connector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discovery_jobs
    ADD CONSTRAINT discovery_jobs_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE SET NULL;


--
-- Name: discovery_jobs discovery_jobs_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discovery_jobs
    ADD CONSTRAINT discovery_jobs_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: engagement_assignments engagement_assignments_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.engagement_assignments
    ADD CONSTRAINT engagement_assignments_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: engagement_assignments engagement_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.engagement_assignments
    ADD CONSTRAINT engagement_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.internal_users(id) ON DELETE CASCADE;


--
-- Name: engagement_scopes engagement_scopes_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.engagement_scopes
    ADD CONSTRAINT engagement_scopes_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: evidence_files evidence_files_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evidence_files
    ADD CONSTRAINT evidence_files_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: evidence_files evidence_files_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evidence_files
    ADD CONSTRAINT evidence_files_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: evidence_files evidence_files_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evidence_files
    ADD CONSTRAINT evidence_files_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: finding_comments finding_comments_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finding_comments
    ADD CONSTRAINT finding_comments_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: finding_comments finding_comments_finding_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finding_comments
    ADD CONSTRAINT finding_comments_finding_id_fkey FOREIGN KEY (finding_id) REFERENCES public.audit_findings(id) ON DELETE CASCADE;


--
-- Name: finding_status_history finding_status_history_changed_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finding_status_history
    ADD CONSTRAINT finding_status_history_changed_by_id_fkey FOREIGN KEY (changed_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: finding_status_history finding_status_history_finding_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finding_status_history
    ADD CONSTRAINT finding_status_history_finding_id_fkey FOREIGN KEY (finding_id) REFERENCES public.audit_findings(id) ON DELETE CASCADE;


--
-- Name: alerts fk_alerts_acknowledged_by_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT fk_alerts_acknowledged_by_id FOREIGN KEY (acknowledged_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: investigations investigations_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.investigations
    ADD CONSTRAINT investigations_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: investigations investigations_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.investigations
    ADD CONSTRAINT investigations_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: investigations investigations_finding_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.investigations
    ADD CONSTRAINT investigations_finding_id_fkey FOREIGN KEY (finding_id) REFERENCES public.audit_findings(id) ON DELETE SET NULL;


--
-- Name: investigations investigations_investigator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.investigations
    ADD CONSTRAINT investigations_investigator_id_fkey FOREIGN KEY (investigator_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: investigations investigations_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.investigations
    ADD CONSTRAINT investigations_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: legal_holds legal_holds_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legal_holds
    ADD CONSTRAINT legal_holds_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: legal_holds legal_holds_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legal_holds
    ADD CONSTRAINT legal_holds_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: legal_holds legal_holds_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legal_holds
    ADD CONSTRAINT legal_holds_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: monitoring_coverage monitoring_coverage_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.monitoring_coverage
    ADD CONSTRAINT monitoring_coverage_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: monitoring_coverage monitoring_coverage_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.monitoring_coverage
    ADD CONSTRAINT monitoring_coverage_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: monitoring_coverage monitoring_coverage_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.monitoring_coverage
    ADD CONSTRAINT monitoring_coverage_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_alert_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES public.alerts(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.internal_users(id) ON DELETE CASCADE;


--
-- Name: refresh_sessions refresh_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refresh_sessions
    ADD CONSTRAINT refresh_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.internal_users(id) ON DELETE CASCADE;


--
-- Name: report_runs report_runs_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_runs
    ADD CONSTRAINT report_runs_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: report_runs report_runs_generated_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_runs
    ADD CONSTRAINT report_runs_generated_by_id_fkey FOREIGN KEY (generated_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: report_runs report_runs_schedule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_runs
    ADD CONSTRAINT report_runs_schedule_id_fkey FOREIGN KEY (schedule_id) REFERENCES public.report_schedules(id) ON DELETE SET NULL;


--
-- Name: report_runs report_runs_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_runs
    ADD CONSTRAINT report_runs_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.report_templates(id) ON DELETE RESTRICT;


--
-- Name: report_schedules report_schedules_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_schedules
    ADD CONSTRAINT report_schedules_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: report_schedules report_schedules_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_schedules
    ADD CONSTRAINT report_schedules_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: report_schedules report_schedules_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_schedules
    ADD CONSTRAINT report_schedules_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.report_templates(id) ON DELETE RESTRICT;


--
-- Name: report_templates report_templates_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_templates
    ADD CONSTRAINT report_templates_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: report_templates report_templates_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_templates
    ADD CONSTRAINT report_templates_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: report_versions report_versions_approved_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_versions
    ADD CONSTRAINT report_versions_approved_by_id_fkey FOREIGN KEY (approved_by_id) REFERENCES public.internal_users(id) ON DELETE SET NULL;


--
-- Name: report_versions report_versions_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_versions
    ADD CONSTRAINT report_versions_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.audit_reports(id) ON DELETE CASCADE;


--
-- Name: retention_policies retention_policies_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retention_policies
    ADD CONSTRAINT retention_policies_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: retention_policies retention_policies_engagement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retention_policies
    ADD CONSTRAINT retention_policies_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES public.audit_engagements(id) ON DELETE CASCADE;


--
-- Name: role_permissions role_permissions_permission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES public.permissions(id) ON DELETE CASCADE;


--
-- Name: role_permissions role_permissions_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE CASCADE;


--
-- Name: signed_integrity_checkpoints signed_integrity_checkpoints_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signed_integrity_checkpoints
    ADD CONSTRAINT signed_integrity_checkpoints_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: system_environments system_environments_system_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_environments
    ADD CONSTRAINT system_environments_system_id_fkey FOREIGN KEY (system_id) REFERENCES public.connected_systems(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.internal_users(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict SEdTaaWpx2EazHp6SBCxV3WQOtmvCzUPZOfY6TCgomd8gHATxZysmkb7iSbNZEC

