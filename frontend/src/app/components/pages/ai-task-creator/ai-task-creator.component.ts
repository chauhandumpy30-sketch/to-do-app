import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AiTaskService, AiTaskPreview } from '../../../services/ai-task.service';
import { TaskService } from '../../../services/task.service';
import { ToastService } from '../../../services/toast.service';

@Component({
  selector: 'app-ai-task-creator',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <!-- Page Header -->
      <div class="flex items-start gap-3">
        <span
          class="w-10 h-10 shrink-0 rounded-xl bg-gradient-to-br from-[#5243E4] to-purple-500 flex items-center justify-center shadow-sm"
        >
          <svg class="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"></path>
          </svg>
        </span>
        <div class="space-y-0.5">
          <h1 class="text-xl sm:text-2xl font-bold text-gray-900">AI Smart Task Creator</h1>
          <p class="text-xs sm:text-sm text-gray-500 leading-relaxed">
            Describe your tasks in plain language — AI extracts titles, dates, times, categories and priorities.
            You review every task and confirm before anything is saved.
          </p>
        </div>
      </div>

      <!-- Graceful degradation when AI is not configured -->
      @if (providerConfigured() === false) {
        <div class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-800">
          <span class="font-bold">AI is not configured on this server yet.</span>
          Set <code class="px-1 rounded bg-amber-100">GEMINI_API_KEY</code> in the backend environment to enable smart
          creation. Manual task creation keeps working as usual.
        </div>
      }

      <!-- Natural Language Input -->
      <div class="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4">
        <label for="ai-instruction" class="block text-xs font-bold text-gray-700">
          What do you need to get done?
        </label>
        <textarea
          id="ai-instruction"
          rows="4"
          maxlength="2000"
          class="w-full resize-y rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-3 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#5243E4]/30 focus:border-[#5243E4] transition-shadow"
          placeholder='e.g. "Tomorrow I need to complete my DBMS assignment, prepare for my AI viva on Monday, and submit my project next Friday at 5 PM. The project submission is very important."'
          [ngModel]="inputText()"
          (ngModelChange)="inputText.set($event)"
        ></textarea>

        <!-- Example suggestions -->
        <div class="space-y-2">
          <p class="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Try an example</p>
          <div class="flex flex-wrap gap-2">
            @for (ex of examples; track ex) {
              <button
                type="button"
                (click)="useExample(ex)"
                class="text-[11px] font-semibold text-gray-600 bg-gray-50 hover:bg-purple-50 hover:text-[#5243E4] border border-gray-200 hover:border-purple-200 rounded-full px-3 py-1.5 transition-colors cursor-pointer"
              >
                {{ ex }}
              </button>
            }
          </div>
        </div>

        <!-- Error banner -->
        @if (error()) {
          <div class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm text-rose-700 flex items-start gap-2 animate-in fade-in duration-150">
            <svg class="w-4 h-4 mt-0.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.74-3L13.74 4a2 2 0 00-3.48 0L3.34 16a2 2 0 001.73 3z"></path>
            </svg>
            <span>{{ error() }}</span>
          </div>
        }

        <div class="flex items-center justify-between gap-3">
          <p class="text-[11px] text-gray-400">{{ inputText().length }}/2000</p>
          <button
            type="button"
            (click)="generate()"
            [disabled]="isParsing() || inputText().trim().length < 3"
            class="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#5243E4] hover:bg-[#4332D4] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
          >
            @if (isParsing()) {
              <svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" class="opacity-25"></circle>
                <path fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" class="opacity-75"></path>
              </svg>
              <span>Extracting tasks...</span>
            } @else {
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"></path>
              </svg>
              <span>Generate Tasks</span>
            }
          </button>
        </div>
      </div>

      <!-- Smart Follow-up Questions -->
      @if (questions().length) {
        <div class="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 sm:p-5 space-y-3 animate-in fade-in duration-150">
          <p class="text-xs font-bold text-amber-800 flex items-center gap-1.5">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path>
            </svg>
            A couple of quick questions
          </p>
          <ul class="space-y-1.5">
            @for (q of questions(); track $index) {
              <li class="text-xs sm:text-sm text-amber-900 flex items-start gap-2">
                <span class="mt-1.5 w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"></span>
                {{ q }}
              </li>
            }
          </ul>
          <p class="text-[11px] text-amber-700 italic">
            Answer in the box above and click Generate again — or simply fix the details directly in the preview cards below.
          </p>
        </div>
      }

      <!-- Extracted Task Preview -->
      @if (previews().length) {
        <div class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-sm sm:text-base font-bold text-gray-900">
              {{ previews().length }} task{{ previews().length === 1 ? '' : 's' }} ready to review
            </h2>
            <p class="text-[11px] text-gray-500 flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"></path>
              </svg>
              Nothing is saved until you confirm.
            </p>
          </div>

          @for (t of previews(); track $index; let i = $index) {
            <div class="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4 animate-in fade-in duration-150">
              <!-- Card header -->
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] font-bold px-2 py-1 rounded-lg bg-purple-50 text-[#5243E4] uppercase tracking-wider">
                  Task {{ i + 1 }}
                </span>
                <button
                  type="button"
                  (click)="removePreview(i)"
                  class="flex items-center gap-1 text-[11px] font-semibold text-gray-400 hover:text-rose-600 hover:bg-rose-50 px-2 py-1 rounded-lg transition-colors cursor-pointer"
                  title="Remove this task"
                >
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path>
                  </svg>
                  Remove
                </button>
              </div>

              <!-- Title -->
              <div>
                <label class="block text-[11px] font-bold text-gray-600 mb-1">Title</label>
                <input
                  type="text"
                  maxlength="200"
                  class="w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-[#5243E4]/30 focus:border-[#5243E4] transition-shadow"
                  [ngModel]="t.title"
                  (ngModelChange)="updatePreview(i, { title: $event })"
                />
              </div>

              <!-- Description -->
              <div>
                <label class="block text-[11px] font-bold text-gray-600 mb-1">Description</label>
                <textarea
                  rows="2"
                  maxlength="2000"
                  class="w-full resize-y rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#5243E4]/30 focus:border-[#5243E4] transition-shadow"
                  placeholder="Optional details..."
                  [ngModel]="t.description"
                  (ngModelChange)="updatePreview(i, { description: $event })"
                ></textarea>
              </div>

              <!-- Category + Priority -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] font-bold text-gray-600 mb-1">Category</label>
                  <select
                    class="w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-[#5243E4]/30 focus:border-[#5243E4] transition-shadow cursor-pointer"
                    [ngModel]="t.category"
                    (ngModelChange)="updateCategory(i, $event)"
                  >
                    @for (c of categoryOptionsFor(t); track c) {
                      <option [value]="c">{{ c }}</option>
                    }
                  </select>
                  @if (!t.category_exists) {
                    <p class="text-[10px] text-[#5243E4] mt-1 font-semibold">
                      New category — it will be created when you save.
                    </p>
                  }
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-gray-600 mb-1">Priority</label>
                  <div class="flex items-center gap-1.5">
                    @for (p of priorityOptions; track p) {
                      <button
                        type="button"
                        (click)="updatePreview(i, { priority: p })"
                        class="flex-1 px-2 py-2.5 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer"
                        [ngClass]="
                          t.priority === p
                            ? p === 'High'
                              ? 'bg-rose-50 border-rose-300 text-rose-600'
                              : p === 'Medium'
                                ? 'bg-amber-50 border-amber-300 text-amber-600'
                                : 'bg-emerald-50 border-emerald-300 text-emerald-600'
                            : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100'
                        "
                      >
                        {{ p }}
                      </button>
                    }
                  </div>
                </div>
              </div>

              <!-- Due date + Time -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] font-bold text-gray-600 mb-1">Due date</label>
                  <input
                    type="date"
                    class="w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-[#5243E4]/30 focus:border-[#5243E4] transition-shadow"
                    [ngModel]="t.due_date || ''"
                    (ngModelChange)="updatePreview(i, { due_date: $event || null })"
                  />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-gray-600 mb-1">Due time</label>
                  <input
                    type="time"
                    class="w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-[#5243E4]/30 focus:border-[#5243E4] transition-shadow"
                    [ngModel]="t.due_time || ''"
                    (ngModelChange)="updatePreview(i, { due_time: $event || null })"
                  />
                  @if (!t.due_time) {
                    <p class="text-[10px] text-gray-400 mt-1">No time stated — left empty on purpose.</p>
                  }
                </div>
              </div>
            </div>
          }

          <!-- Confirmation bar -->
          <div class="sticky bottom-4 bg-white border border-gray-200 rounded-2xl shadow-lg px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <p class="text-xs font-bold text-gray-700">
              {{ previews().length }} task{{ previews().length === 1 ? '' : 's' }} ready to save
            </p>
            <div class="flex items-center gap-2">
              <button
                type="button"
                (click)="cancel()"
                [disabled]="isSaving()"
                class="px-4 py-2.5 rounded-xl text-xs font-semibold text-gray-600 bg-white border border-gray-200 hover:bg-gray-50 disabled:opacity-50 transition-colors cursor-pointer"
              >
                Start Over
              </button>
              <button
                type="button"
                (click)="confirmSave()"
                [disabled]="isSaving() || !previews().length"
                class="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#5243E4] hover:bg-[#4332D4] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
              >
                @if (isSaving()) {
                  <svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" class="opacity-25"></circle>
                    <path fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" class="opacity-75"></path>
                  </svg>
                  <span>Saving...</span>
                } @else {
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path>
                  </svg>
                  <span>Confirm &amp; Save</span>
                }
              </button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class AiTaskCreatorComponent implements OnInit {
  private aiTaskService = inject(AiTaskService);
  private taskService = inject(TaskService);
  private toastService = inject(ToastService);

  // State
  inputText = signal('');
  isParsing = signal(false);
  isSaving = signal(false);
  error = signal('');
  questions = signal<string[]>([]);
  previews = signal<AiTaskPreview[]>([]);
  existingCategories = signal<string[]>(['Work', 'Personal', 'Study', 'Other']);
  providerConfigured = signal<boolean | null>(null);

  priorityOptions: Array<'Low' | 'Medium' | 'High'> = ['Low', 'Medium', 'High'];

  examples: string[] = [
    'Complete my assignment tomorrow.',
    'Submit my project next Friday at 5 PM. It is very important.',
    'Tomorrow finish my DBMS assignment, prepare for AI viva on Monday, and call my teammate at 4 PM.',
    'Prepare for the database exam this Sunday.',
    'Call Rahul tomorrow.',
    'Finish the presentation by the end of this week.',
  ];

  ngOnInit(): void {
    // Provider status (graceful degradation — page still works without AI)
    this.aiTaskService.providers().subscribe({
      next: (res) => {
        const gemini = res.providers?.find((p) => p.id === 'gemini');
        this.providerConfigured.set(Boolean(gemini?.configured));
      },
      error: () => this.providerConfigured.set(false),
    });
  }

  useExample(example: string): void {
    this.inputText.set(example);
    this.error.set('');
  }

  generate(): void {
    const text = this.inputText().trim();
    if (text.length < 3 || this.isParsing()) {
      if (text.length < 3) this.toastService.show('Please describe the task(s) you want to create first', 'warning');
      return;
    }

    this.isParsing.set(true);
    this.error.set('');
    this.questions.set([]);
    this.previews.set([]);

    this.aiTaskService.parse(text, this.getTimezone()).subscribe({
      next: (res) => {
        this.isParsing.set(false);
        if (res.existing_categories?.length) {
          this.existingCategories.set(res.existing_categories);
        }
        this.previews.set((res.tasks || []).map((t) => ({ ...t })));
        this.questions.set(res.questions || []);
        if (!res.tasks?.length && !res.questions?.length) {
          this.error.set('No tasks could be extracted from that instruction. Try rephrasing it.');
        }
      },
      error: (err) => {
        this.isParsing.set(false);
        this.error.set(this.aiTaskService.errorMessage(err));
      },
    });
  }

  updatePreview(index: number, patch: Partial<AiTaskPreview>): void {
    this.previews.update((arr) => arr.map((t, i) => (i === index ? { ...t, ...patch } : t)));
  }

  updateCategory(index: number, category: string): void {
    const exists = this.existingCategories().some((c) => c.toLowerCase() === category.toLowerCase());
    this.updatePreview(index, { category, category_exists: exists });
  }

  removePreview(index: number): void {
    this.previews.update((arr) => arr.filter((_, i) => i !== index));
    if (!this.previews().length) this.questions.set([]);
  }

  categoryOptionsFor(task: AiTaskPreview): string[] {
    const options = [...this.existingCategories()];
    if (task.category && !options.some((c) => c.toLowerCase() === task.category.toLowerCase())) {
      options.push(task.category); // keep the AI's new-category suggestion selectable
    }
    return options;
  }

  confirmSave(): void {
    const tasks = this.previews();
    if (!tasks.length || this.isSaving()) return; // no duplicate submissions

    this.isSaving.set(true);
    this.aiTaskService.confirm(tasks).subscribe({
      next: (res) => {
        this.isSaving.set(false);
        this.toastService.show(res.message || 'Tasks created successfully!', 'success');
        this.previews.set([]);
        this.questions.set([]);
        this.inputText.set('');
        this.error.set('');
        this.taskService.fetchTasks(); // refresh dashboard / task list
      },
      error: (err) => {
        this.isSaving.set(false);
        this.toastService.show(this.aiTaskService.errorMessage(err), 'error');
      },
    });
  }

  cancel(): void {
    if (this.isSaving()) return;
    this.previews.set([]);
    this.questions.set([]);
    this.error.set('');
  }

  private getTimezone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }
}
