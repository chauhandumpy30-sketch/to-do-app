import { Injectable, signal, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { Task, TaskPriority } from '../models/task.model';

export type AiProvider = 'gemini' | 'grok';

export interface AiProviderStatus {
  provider: AiProvider;
  configured: boolean;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantReply {
  success: boolean;
  reply: string;
  provider: AiProvider;
}

export interface AiSubtask {
  title: string;
  description: string;
  priority: TaskPriority;
}

export interface BreakdownResponse {
  success: boolean;
  subtasks: AiSubtask[];
  provider: AiProvider;
}

export interface PrioritySuggestion {
  priority: TaskPriority;
  reason: string;
  recommendation: string;
}

export interface PriorityResponse {
  success: boolean;
  suggestion: PrioritySuggestion;
  provider: AiProvider;
}

export interface DescriptionResponse {
  success: boolean;
  description: string;
  objectives: string[];
  steps: string[];
  provider: AiProvider;
}

export interface ScheduleItem {
  startTime: string;
  endTime: string;
  title: string;
  reason: string;
}

export interface DailyPlanResponse {
  success: boolean;
  schedule: ScheduleItem[];
  summary: string;
  date: string;
  availableHours: string | null;
  provider: AiProvider;
}

export interface AiInsights {
  summary: string;
  trends: string;
  recommendations: string[];
}

export interface InsightsResponse {
  success: boolean;
  insights: AiInsights;
  stats: Record<string, number>;
  provider: AiProvider;
}

export interface ReportHighlight {
  label: string;
  value: string;
}

export interface AiReport {
  title: string;
  reportType: 'daily' | 'weekly' | 'monthly';
  period: string;
  generatedAt: string;
  overview: string;
  highlights: ReportHighlight[];
  analysis: string;
  recommendations: string[];
  stats: Record<string, number>;
}

export interface ReportResponse {
  success: boolean;
  report: AiReport;
  provider: AiProvider;
}

export interface AiApiResponse {
  success: boolean;
  message?: string;
  code?: string;
}

@Injectable({
  providedIn: 'root',
})
export class AiService {
  private http = inject(HttpClient);

  private readonly API_URL = `${environment.apiUrl}/ai`;
  private readonly PROVIDER_STORAGE_KEY = 'taskflow_ai_provider';

  /** Provider selected by the user (persisted locally — never contains keys). */
  provider = signal<AiProvider>(this.loadProvider());

  /** Provider configuration status as reported by the backend (no secrets). */
  providerStatuses = signal<AiProviderStatus[]>([]);

  /** Task currently being broken down into subtasks (drives the global modal). */
  breakdownTask = signal<Task | null>(null);

  setProvider(provider: AiProvider): void {
    this.provider.set(provider);
    try {
      localStorage.setItem(this.PROVIDER_STORAGE_KEY, provider);
    } catch {
      /* storage unavailable — keep in-memory selection */
    }
  }

  private loadProvider(): AiProvider {
    try {
      const saved = localStorage.getItem(this.PROVIDER_STORAGE_KEY);
      return saved === 'grok' ? 'grok' : 'gemini';
    } catch {
      return 'gemini';
    }
  }

  isOpen(): boolean {
    return this.breakdownTask() !== null;
  }

  openBreakdown(task: Task): void {
    this.breakdownTask.set(task);
  }

  closeBreakdown(): void {
    this.breakdownTask.set(null);
  }

  /* ----------------------------- User AI ----------------------------- */

  fetchStatus(): Observable<{ success: boolean; providers: AiProviderStatus[] }> {
    return this.http.get<{ success: boolean; providers: AiProviderStatus[] }>(`${this.API_URL}/status`);
  }

  assistant(message: string, history: ChatMessage[] = []): Observable<AssistantReply> {
    return this.http.post<AssistantReply>(`${this.API_URL}/assistant`, {
      provider: this.provider(),
      message,
      history,
    });
  }

  taskBreakdown(title: string, description: string): Observable<BreakdownResponse> {
    return this.http.post<BreakdownResponse>(`${this.API_URL}/task-breakdown`, {
      provider: this.provider(),
      title,
      description,
    });
  }

  taskPriority(payload: {
    title: string;
    description?: string;
    dueDate?: string;
    currentPriority?: string;
  }): Observable<PriorityResponse> {
    return this.http.post<PriorityResponse>(`${this.API_URL}/task-priority`, {
      provider: this.provider(),
      ...payload,
    });
  }

  taskDescription(title: string, category?: string): Observable<DescriptionResponse> {
    return this.http.post<DescriptionResponse>(`${this.API_URL}/task-description`, {
      provider: this.provider(),
      title,
      category,
    });
  }

  dailyPlan(availableHours: string, date?: string): Observable<DailyPlanResponse> {
    return this.http.post<DailyPlanResponse>(`${this.API_URL}/daily-plan`, {
      provider: this.provider(),
      availableHours,
      date,
    });
  }

  /* ----------------------------- Admin AI ----------------------------- */

  adminInsights(period = ''): Observable<InsightsResponse> {
    return this.http.post<InsightsResponse>(`${this.API_URL}/admin-insights`, {
      provider: this.provider(),
      period,
    });
  }

  adminReport(reportType: 'daily' | 'weekly' | 'monthly', period = ''): Observable<ReportResponse> {
    return this.http.post<ReportResponse>(`${this.API_URL}/admin-report`, {
      provider: this.provider(),
      reportType,
      period,
    });
  }

  adminAssistant(message: string, history: ChatMessage[] = []): Observable<AssistantReply> {
    return this.http.post<AssistantReply>(`${this.API_URL}/admin-assistant`, {
      provider: this.provider(),
      message,
      history,
    });
  }

  /* ----------------------------- Helpers ----------------------------- */

  /** Extract a readable error message from an HTTP error response. */
  errorMessage(error: unknown, fallback = 'AI request failed. Please try again.'): string {
    const err = error as { error?: AiApiResponse; message?: string };
    return err?.error?.message || err?.message || fallback;
  }

  /** Copy text to the clipboard, returning success for UI feedback. */
  async copyToClipboard(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
}
