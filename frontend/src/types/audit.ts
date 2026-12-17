export interface ClientItem {
  id: string;
  client_code: string;
  company_name: string;
  industry: string | null;
  status: string;
  risk_classification: string;
  created_at?: string;
}

export interface SystemItem {
  id: string;
  client_id: string;
  engagement_id?: string;
  name: string;
  system_type: string;
  hosting_model: string;
  status: string;
  created_at?: string;
}

export interface AuditEventItem {
  id: string;
  client_id: string;
  engagement_id?: string;
  system_id: string;
  event_type: string;
  event_category: string;
  event_source: string;
  actor_id: string | null;
  actor_name: string | null;
  component_type?: string | null;
  component_name: string | null;
  record_id: string | null;
  field_name: string | null;
  property_name: string | null;
  old_value: unknown;
  new_value: unknown;
  occurred_at: string | null;
  observed_at: string;
  sequence_no?: number;
  integrity_hash?: string;
  metadata?: Record<string, unknown>;
}
