import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { Task } from '../models/task.model';

/** Structured task preview returned by POST /api/ai-tasks/parse (never saved yet). */
export interface AiTaskPreview {
  title: string;
  description: string;
  category: string;
  category_exists: boolean;
  priority: 'Low' | 'Medium' | 'High';
  due_date: string | null; // YYYY-MM-DD
  due_time: string | null; // HH:MM (24h)
}

export interface ParseResponse {
  success: boolean;
  requires_clarification: boolean;
  questions: string[];
  tasks: AiTaskPreview[];
  existing_categories: string[];
  reference_date: string;
}

export interface ConfirmResponse {
  success: boolean;
  message?: string;
  tasks?: Task[];
  errors?: string[];
}

export interface AiProvider {
  id: string;
  name: string;
  configured: boolean;
  model: string | null;
}

export interface ProvidersResponse {
  success: boolean;
  providers: AiProvider[];
}

@Injectable({ providedIn: 'root' })
export class AiTaskService {
  private http = inject(HttpClient);

  private readonly API_URL = `${environment.apiUrl}/ai-tasks`;

  /** POST /api/ai-tasks/parse — natural language → validated task previews. */
  parse(text: string, timezone: string): Observable<ParseResponse> {
    return this.http.post<ParseResponse>(`${this.API_URL}/parse`, { text, timezone });
  }

  /** POST /api/ai-tasks/confirm — user-approved previews → saved tasks. */
  confirm(tasks: AiTaskPreview[]): Observable<ConfirmResponse> {
    return this.http.post<ConfirmResponse>(`${this.API_URL}/confirm`, { tasks });
  }

  /** GET /api/ai-tasks/providers — provider status (no keys exposed). */
  providers(): Observable<ProvidersResponse> {
    return this.http.get<ProvidersResponse>(`${this.API_URL}/providers`);
  }

  /** User-facing error message from any failed AI request. */
  errorMessage(err: unknown): string {
    const e = err as { error?: { message?: string; errors?: string[] }; status?: number; message?: string };
    if (e?.error?.errors?.length) return e.error.errors.join(' ');
    if (e?.error?.message) return e.error.message;
    if (e?.status === 0) return 'Cannot reach the server. Please check your connection.';
    return e?.message || 'Something went wrong. Please try again.';
  }
}
