import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AiService, DailyPlanResponse, ScheduleItem } from '../../../services/ai.service';
import { ToastService } from '../../../services/toast.service';

@Component({
  selector: 'app-ai-planner',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="space-y-5 animate-in fade-in duration-200 max-w-4xl mx-auto">
      <!-- Header -->
      <div class="bg-white rounded-2xl border border-gray-200/80 shadow-xs p-5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div class="flex items-start gap-3">
            <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 text-white flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path>
              </svg>
            </div>
            <div>
              <h1 class="text-lg font-bold text-[#1E1B4B]">Smart Daily Planner</h1>
              <p class="text-xs text-gray-500 mt-0.5">
                AI-organized schedule based on your pending tasks, priorities and deadlines.
              </p>
            </div>
          </div>

          <!-- Provider Selector -->
          <div class="flex items-center gap-2">
            <label for="planner-provider" class="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Provider</label>
            <select
              id="planner-provider"
              [ngModel]="aiService.provider()"
              (ngModelChange)="aiService.setProvider($event)"
              class="px-3 py-2 text-xs bg-white border border-gray-200 rounded-xl text-gray-700 font-semibold focus:border-[#5243E4] focus:outline-none cursor-pointer"
            >
              <option value="gemini">Google Gemini</option>
              <option value="grok">Grok (xAI)</option>
            </select>
          </div>
        </div>

        <!-- Planner Controls -->
        <div class="mt-4 flex flex-col sm:flex-row sm:items-end gap-3">
          <div>
            <label class="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">
              Available working hours
            </label>
            <div class="flex items-center gap-2">
              <input
                type="text"
                [(ngModel)]="availableHours"
                placeholder="09:00-17:00"
                class="px-3.5 py-2 text-sm w-40 rounded-xl border border-gray-200 focus:border-[#5243E4] focus:ring-2 focus:ring-[#5243E4]/15 focus:outline-none bg-white"
              />
              <span class="text-[11px] text-gray-400">24h format, e.g. 09:00-17:00</span>
            </div>
          </div>

          <button
            type="button"
            (click)="generate()"
            [disabled]="loading()"
            class="sm:ml-auto px-5 py-2.5 text-xs font-bold bg-[#5243E4] hover:bg-[#4332D4] text-white rounded-xl shadow-button transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            @if (loading()) {
              <svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" class="opacity-25"></circle>
                <path fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" class="opacity-75"></path>
              </svg>
              <span>Planning...</span>
            } @else {
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M13 10V3L4 14h7v7l9-11h-7z"></path>
              </svg>
              <span>Generate My Day</span>
            }
          </button>
        </div>

        <p class="mt-3 text-[11px] text-gray-400 leading-relaxed">
          ⚠️ Your pending task information may be sent to the selected AI provider. This planner only
          <strong>suggests</strong> a schedule — it never changes your task deadlines or statuses.
        </p>
      </div>

      <!-- Error -->
      @if (error()) {
        <div class="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 text-xs text-rose-600 font-medium">
          {{ error() }}
        </div>
      }

      <!-- Empty State -->
      @if (!plan() && !loading() && !error()) {
        <div class="bg-white rounded-2xl border border-dashed border-gray-300 p-10 flex flex-col items-center text-center space-y-3">
          <div class="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-500 flex items-center justify-center">
            <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"></path>
            </svg>
          </div>
          <p class="text-sm font-bold text-gray-600">No schedule generated yet</p>
          <p class="text-xs text-gray-400 max-w-sm">
            Enter your available working hours and click "Generate My Day" to receive an AI-organized
            plan of your pending tasks.
          </p>
        </div>
      }

      <!-- Generated Plan -->
      @if (plan(); as p) {
        <div class="bg-white rounded-2xl border border-gray-200/80 shadow-xs overflow-hidden">
          <!-- Plan Header -->
          <div class="px-5 py-4 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/50">
            <div>
              <h2 class="text-sm font-bold text-[#1E1B4B]">Your plan for {{ p.date }}</h2>
              @if (p.availableHours) {
                <p class="text-[11px] text-gray-500 mt-0.5">Available: {{ p.availableHours }}</p>
              }
            </div>
            <button
              type="button"
              (click)="copyPlan()"
              class="self-start sm:self-auto px-3 py-1.5 text-[11px] font-bold text-[#5243E4] bg-purple-50 hover:bg-purple-100 border border-purple-100 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path>
              </svg>
              Copy Plan
            </button>
          </div>

          @if (p.summary) {
            <div class="px-5 py-3 border-b border-gray-100 text-xs text-gray-600 leading-relaxed">
              {{ p.summary }}
            </div>
          }

          <!-- Timeline -->
          <div class="p-5 space-y-3">
            @for (item of p.schedule; track $index) {
              <div class="flex gap-4 group">
                <!-- Time Column -->
                <div class="w-24 sm:w-28 shrink-0 text-right pt-1">
                  <p class="text-xs font-bold text-[#5243E4] tabular-nums">{{ item.startTime }}</p>
                  <p class="text-[10px] text-gray-400 tabular-nums">– {{ item.endTime }}</p>
                </div>

                <!-- Connector -->
                <div class="relative flex flex-col items-center">
                  <span class="w-2.5 h-2.5 rounded-full bg-[#5243E4] mt-1.5 ring-4 ring-purple-100"></span>
                  @if (!$last) {
                    <span class="flex-1 w-px bg-purple-100 mt-1"></span>
                  }
                </div>

                <!-- Content -->
                <div class="flex-1 pb-3">
                  <div class="bg-white border border-gray-200 group-hover:border-[#5243E4]/40 rounded-xl px-4 py-2.5 transition-colors">
                    <p class="text-sm font-semibold text-[#1E1B4B]">{{ item.title }}</p>
                    @if (item.reason) {
                      <p class="text-[11px] text-gray-500 mt-1 leading-relaxed">{{ item.reason }}</p>
                    }
                  </div>
                </div>
              </div>
            }
          </div>

          <div class="px-5 py-3 border-t border-gray-100 bg-slate-50/50 text-[11px] text-gray-400">
            Suggestions only — your tasks, deadlines and statuses were not modified.
          </div>
        </div>
      }
    </div>
  `,
})
export class AiPlannerComponent implements OnInit {
  aiService = inject(AiService);
  private toastService = inject(ToastService);

  availableHours = '09:00-17:00';
  loading = signal(false);
  error = signal('');
  plan = signal<DailyPlanResponse | null>(null);

  ngOnInit(): void {
    this.aiService.fetchStatus().subscribe({
      next: (res) => {
        if (res.providers) this.aiService.providerStatuses.set(res.providers);
      },
      error: () => undefined,
    });
  }

  generate(): void {
    const hours = this.availableHours.trim();
    if (!/^\d{1,2}:\d{2}\s*[-–to]+\s*\d{1,2}:\d{2}$/i.test(hours)) {
      this.error.set('Please enter available hours in 24h format, e.g. 09:00-17:00.');
      return;
    }

    this.loading.set(true);
    this.error.set('');

    this.aiService.dailyPlan(hours).subscribe({
      next: (res) => {
        this.loading.set(false);
        this.plan.set(res);
        this.toastService.show('Daily plan generated!', 'success');
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(this.aiService.errorMessage(err));
      },
    });
  }

  async copyPlan(): Promise<void> {
    const p = this.plan();
    if (!p) return;

    const text = [
      `TaskFlow Daily Plan — ${p.date}`,
      p.availableHours ? `Available: ${p.availableHours}` : '',
      '',
      p.summary,
      '',
      ...p.schedule.map((s: ScheduleItem) => `${s.startTime} – ${s.endTime}  ${s.title}${s.reason ? `\n    Why: ${s.reason}` : ''}`),
      '',
      '(Generated by TaskFlow AI)',
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    const ok = await this.aiService.copyToClipboard(text);
    this.toastService.show(ok ? 'Plan copied to clipboard' : 'Copy failed', ok ? 'success' : 'error');
  }
}
