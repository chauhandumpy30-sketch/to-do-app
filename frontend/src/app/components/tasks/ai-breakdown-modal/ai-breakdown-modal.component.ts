import { Component, OnInit, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AiService, AiSubtask } from '../../../services/ai.service';
import { TaskService } from '../../../services/task.service';
import { ToastService } from '../../../services/toast.service';
import { TaskPriority } from '../../../models/task.model';

interface EditableSubtask extends AiSubtask {
  selected: boolean;
}

@Component({
  selector: 'app-ai-breakdown-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (aiService.breakdownTask(); as task) {
      <div class="fixed inset-0 z-50 overflow-y-auto">
        <!-- Backdrop -->
        <div
          class="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity"
          (click)="close()"
        ></div>

        <div class="flex min-h-full items-center justify-center p-4">
          <div class="relative w-full max-w-2xl bg-white rounded-2xl shadow-xl border border-gray-100 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <!-- Header -->
            <div class="flex items-start justify-between px-6 py-4 border-b border-gray-100 bg-slate-50/60">
              <div class="min-w-0 pr-3">
                <h2 class="text-base font-bold text-[#1E1B4B] flex items-center gap-2">
                  <span class="w-6 h-6 rounded-lg bg-gradient-to-br from-[#5243E4] to-purple-500 text-white flex items-center justify-center shrink-0">
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M13 10V3L4 14h7v7l9-11h-7z"></path>
                    </svg>
                  </span>
                  AI Task Breakdown
                </h2>
                <p class="text-xs text-gray-500 mt-1 truncate">Breaking down: "{{ task.title }}"</p>
              </div>
              <button
                type="button"
                (click)="close()"
                class="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer shrink-0"
              >
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
                </svg>
              </button>
            </div>

            <!-- Body -->
            <div class="p-6 space-y-4 max-h-[60vh] overflow-y-auto">
              <!-- Loading -->
              @if (loading()) {
                <div class="flex flex-col items-center justify-center py-10 space-y-3">
                  <svg class="w-7 h-7 text-[#5243E4] animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" class="opacity-25"></circle>
                    <path fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" class="opacity-75"></path>
                  </svg>
                  <p class="text-xs font-medium text-gray-500">AI is analyzing your task...</p>
                </div>
              }

              <!-- Error -->
              @if (error()) {
                <div class="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 space-y-2">
                  <p class="text-xs text-rose-600 font-medium">{{ error() }}</p>
                  <button
                    type="button"
                    (click)="retry()"
                    class="px-3 py-1.5 text-[11px] font-bold text-white bg-rose-500 hover:bg-rose-600 rounded-lg transition-colors cursor-pointer"
                  >
                    Try Again
                  </button>
                </div>
              }

              <!-- Suggestions -->
              @if (!loading() && subtasks().length > 0) {
                <!-- Toolbar -->
                <div class="flex items-center justify-between">
                  <label class="flex items-center gap-2 text-xs font-semibold text-gray-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      [ngModel]="allSelected()"
                      (ngModelChange)="toggleAll($event)"
                      class="w-4 h-4 rounded accent-[#5243E4] cursor-pointer"
                    />
                    Select all ({{ selectedCount() }}/{{ subtasks().length }})
                  </label>
                  <span class="text-[10px] text-gray-400">Edit, remove or uncheck suggestions before adding</span>
                </div>

                <!-- Subtask Rows -->
                <div class="space-y-3">
                  @for (s of subtasks(); track $index) {
                    <div
                      class="rounded-xl border p-3.5 transition-all"
                      [ngClass]="s.selected ? 'border-[#5243E4]/40 bg-[#FAF9FF]' : 'border-gray-200 bg-white opacity-70'"
                    >
                      <div class="flex items-start gap-3">
                        <input
                          type="checkbox"
                          [(ngModel)]="s.selected"
                          class="mt-1 w-4 h-4 rounded accent-[#5243E4] cursor-pointer shrink-0"
                        />
                        <div class="flex-1 min-w-0 space-y-2">
                          <!-- Title -->
                          <input
                            type="text"
                            [(ngModel)]="s.title"
                            class="w-full px-2.5 py-1.5 text-sm font-semibold text-[#1E1B4B] bg-transparent border border-transparent hover:border-gray-200 focus:border-[#5243E4] focus:bg-white rounded-lg focus:outline-none transition-all"
                          />
                          <!-- Description -->
                          <textarea
                            [(ngModel)]="s.description"
                            rows="2"
                            placeholder="Subtask description..."
                            class="w-full px-2.5 py-1.5 text-xs text-gray-600 bg-transparent border border-transparent hover:border-gray-200 focus:border-[#5243E4] focus:bg-white rounded-lg focus:outline-none resize-none transition-all"
                          ></textarea>
                          <!-- Priority + Remove -->
                          <div class="flex items-center justify-between gap-2">
                            <select
                              [(ngModel)]="s.priority"
                              class="px-2 py-1 text-[11px] font-bold rounded-lg border border-gray-200 bg-white focus:border-[#5243E4] focus:outline-none cursor-pointer"
                              [ngClass]="priorityChipClass(s.priority)"
                            >
                              <option value="High">High</option>
                              <option value="Medium">Medium</option>
                              <option value="Low">Low</option>
                            </select>
                            <button
                              type="button"
                              (click)="removeAt($index)"
                              class="p-1.5 text-gray-300 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                              title="Remove suggestion"
                            >
                              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path>
                              </svg>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  }
                </div>
              }
            </div>

            <!-- Footer -->
            <div class="flex items-center justify-between gap-3 px-6 py-4 border-t border-gray-100 bg-slate-50/60">
              <button
                type="button"
                (click)="close()"
                class="px-4 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                (click)="addSelected()"
                [disabled]="loading() || adding() || selectedCount() === 0"
                class="px-5 py-2 text-xs font-bold bg-[#5243E4] hover:bg-[#4332D4] text-white rounded-xl shadow-button transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
              >
                @if (adding()) {
                  <svg class="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" class="opacity-25"></circle>
                    <path fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" class="opacity-75"></path>
                  </svg>
                  <span>Adding...</span>
                } @else {
                  <span>Add Selected Tasks ({{ selectedCount() }})</span>
                }
              </button>
            </div>
          </div>
        </div>
      </div>
    }
  `,
})
export class AiBreakdownModalComponent implements OnInit {
  aiService = inject(AiService);
  private taskService = inject(TaskService);
  private toastService = inject(ToastService);

  subtasks = signal<EditableSubtask[]>([]);
  loading = signal(false);
  adding = signal(false);
  error = signal('');

  private generatedForId: string | null = null;

  constructor() {
    // Auto-generate when a task is opened in the modal; reset when closed
    effect(() => {
      const task = this.aiService.breakdownTask();
      if (task) {
        if (this.generatedForId !== task.id) {
          this.generatedForId = task.id;
          this.generate(task);
        }
      } else {
        this.generatedForId = null;
        this.subtasks.set([]);
        this.error.set('');
      }
    });
  }

  ngOnInit(): void {}

  // Template helpers
  selectedCount = (): number => this.subtasks().filter((s) => s.selected).length;

  allSelected(): boolean {
    const list = this.subtasks();
    return list.length > 0 && list.every((s) => s.selected);
  }

  toggleAll(checked: boolean): void {
    this.subtasks.update((list) => list.map((s) => ({ ...s, selected: checked })));
  }

  priorityChipClass(priority: TaskPriority): string {
    if (priority === 'High') return 'text-rose-600 border-rose-200 bg-rose-50';
    if (priority === 'Medium') return 'text-amber-600 border-amber-200 bg-amber-50';
    return 'text-emerald-600 border-emerald-200 bg-emerald-50';
  }

  removeAt(index: number): void {
    this.subtasks.update((list) => list.filter((_, i) => i !== index));
  }

  retry(): void {
    const task = this.aiService.breakdownTask();
    if (task) this.generate(task);
  }

  close(): void {
    if (this.adding()) return;
    this.aiService.closeBreakdown();
  }

  private generate(task: { title: string; description?: string }): void {
    this.loading.set(true);
    this.error.set('');
    this.subtasks.set([]);

    this.aiService.taskBreakdown(task.title, task.description || '').subscribe({
      next: (res) => {
        this.loading.set(false);
        this.subtasks.set(res.subtasks.map((s) => ({ ...s, selected: true })));
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(this.aiService.errorMessage(err));
      },
    });
  }

  addSelected(): void {
    const task = this.aiService.breakdownTask();
    const selected = this.subtasks().filter((s) => s.selected && s.title.trim().length >= 2);
    if (!task || selected.length === 0) return;

    this.adding.set(true);
    let remaining = selected.length;
    let failures = 0;

    selected.forEach((s) => {
      this.taskService.addTask(
        {
          title: s.title.trim(),
          description: s.description?.trim() || '',
          dueDate: task.dueDate || '',
          priority: s.priority,
          category: task.category,
          status: 'Pending',
        },
        {
          silent: true,
          onComplete: (ok) => {
            if (!ok) failures += 1;
            remaining -= 1;
            if (remaining === 0) {
              this.adding.set(false);
              const added = selected.length - failures;
              this.aiService.closeBreakdown();
              if (failures === 0) {
                this.toastService.show(`Added ${added} subtask(s) as new tasks`, 'success');
              } else {
                this.toastService.show(`Added ${added} task(s), ${failures} failed`, 'warning');
              }
            }
          },
        }
      );
    });
  }
}
