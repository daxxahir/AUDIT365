export interface Audit360Event {
  event_type: string;
  event_category: string;
  event_source: string;
  source_event_id?: string;
  correlation_id?: string;
  metadata?: Record<string, unknown>;
}

export class Audit360Client {
  private buffer: Audit360Event[] = [];

  constructor(
    private readonly baseUrl: string,
    private readonly accessToken: string,
    private readonly systemId: string,
  ) {}

  queueEvent(event: Audit360Event): void {
    this.buffer.push({
      ...event,
      source_event_id: event.source_event_id || crypto.randomUUID(),
    });
  }

  async flush(): Promise<{ accepted: number; duplicates: number }> {
    if (this.buffer.length === 0) return { accepted: 0, duplicates: 0 };
    const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/api/v1/events/ingest`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ system_id: this.systemId, events: this.buffer }),
    });
    if (!res.ok) {
      throw new Error(`AUDIT360 ingest failed: ${res.status}`);
    }
    const data = (await res.json()) as { accepted: number; duplicates: number };
    this.buffer = [];
    return data;
  }
}
