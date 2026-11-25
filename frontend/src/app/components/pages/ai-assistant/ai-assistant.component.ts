import { Component, OnInit, ViewChild, ElementRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AiService, AiProvider, ChatMessage } from '../../../services/ai.service';
import { ToastService } from '../../../services/toast.service';

interface UiMessage {
  role: 'user' | 'assistant' | 'error';
  content: string;
}

@Component({
  selector: 'app-ai-assistant',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="space-y-5 animate-in fade-in duration-200 max-w-4xl mx-auto">
      <!-- Header -->
      <div class="bg-white rounded-2xl border border-gray-200/80 shadow-xs p-5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div class="flex items-start gap-3">
            <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-[#5243E4] to-purple-500 text-white flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"></path>
              </svg>
            </div>
            <div>
              <h1 class="text-lg font-bold text-[#1E1B4B]">AI Personal Assistant</h1>
              <p class="text-xs text-gray-500 mt-0.5">
                Ask questions about your own tasks — answers are based on your real task data.
              </p>
            </div>
          </div>

          <!-- Provider Selector -->
          <div class="flex items-center gap-2">
            <label for="ai-provider" class="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Provider</label>
            <select
              id="ai-provider"
              [ngModel]="aiService.provider()"
              (ngModelChange)="aiService.setProvider($event)"
              class="px-3 py-2 text-xs bg-white border border-gray-200 rounded-xl text-gray-700 font-semibold focus:border-[#5243E4] focus:outline-none cursor-pointer"
            >
              <option value="gemini">Google Gemini</option>
              <option value="grok">Grok (xAI)</option>
            </select>
          </div>
        </div>

        <!-- Provider not configured warning -->
        @if (providerNotConfigured()) {
          <div class="mt-4 px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-700 font-medium flex items-center gap-2">
            <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path>
            </svg>
            {{ selectedProviderLabel() }} is not configured on the server. Add its API key to backend/.env to enable it.
          </div>
        }

        <!-- Data sharing notice -->
        <p class="mt-3 text-[11px] text-gray-400 leading-relaxed">
          ⚠️ When you use AI features, relevant task information (titles, status, priorities, due dates) may be sent to the selected AI provider.
          Passwords, tokens and other users' tasks are never sent.
        </p>
      </div>

      <!-- Chat Window -->
      <div class="bg-white rounded-2xl border border-gray-200/80 shadow-xs flex flex-col overflow-hidden">
        <!-- Messages -->
        <div
          #chatWindow
          class="flex-1 p-4 sm:p-5 space-y-4 overflow-y-auto"
          style="min-height: 320px; max-height: 55vh"
        >
          @if (messages().length === 0) {
            <!-- Empty State -->
            <div class="flex flex-col items-center justify-center text-center py-10 space-y-4">
              <div class="w-14 h-14 rounded-2xl bg-purple-50 text-[#5243E4] flex items-center justify-center">
                <svg class="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"></path>
                </svg>
              </div>
              <div>
                <p class="text-sm font-bold text-gray-700">How can I help with your tasks?</p>
                <p class="text-xs text-gray-400 mt-1">Try one of these questions:</p>
              </div>
              <div class="flex flex-wrap justify-center gap-2 max-w-lg">
                @for (s of suggestions; track s) {
                  <button
                    type="button"
                    (click)="askSuggestion(s)"
                    class="px-3 py-1.5 text-xs font-medium bg-[#FAF9FF] border border-purple-100 text-[#5243E4] rounded-full hover:bg-purple-100 transition-colors cursor-pointer"
                  >
                    {{ s }}
                  </button>
                }
              </div>
            </div>
          }

          @for (msg of messages(); track $index) {
            @if (msg.role === 'user') {
              <!-- User Bubble -->
              <div class="flex justify-end">
                <div class="max-w-[80%] px-4 py-2.5 rounded-2xl rounded-br-md bg-[#5243E4] text-white text-sm leading-relaxed whitespace-pre-wrap">
                  {{ msg.content }}
                </div>
              </div>
            } @else if (msg.role === 'assistant') {
              <!-- Assistant Bubble -->
              <div class="flex justify-start group">
                <div class="max-w-[85%] bg-gray-50 border border-gray-100 rounded-2xl rounded-bl-md px-4 py-2.5 text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
                  {{ msg.content }}
                </div>
                <button
                  type="button"
                  (click)="copyMessage(msg.content)"
                  class="ml-2 self-end p-1.5 text-gray-300 hover:text-[#5243E4] hover:bg-purple-50 rounded-lg opacity-0 group-hover:opacity-100 transition-all cursor-pointer"
                  title="Copy response"
                >
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path>
                  </svg>
                </button>
              </div>
            } @else {
              <!-- Error Bubble -->
              <div class="flex justify-start">
                <div class="max-w-[85%] px-4 py-2.5 rounded-2xl rounded-bl-md bg-rose-50 border border-rose-100 text-xs text-rose-600 font-medium leading-relaxed">
                  {{ msg.content }}
                </div>
              </div>
            }
          }

          @if (loading()) {
            <!-- Typing Indicator -->
            <div class="flex justify-start">
              <div class="bg-gray-50 border border-gray-100 rounded-2xl rounded-bl-md px-4 py-3 flex items-center gap-1.5">
                <span class="w-2 h-2 rounded-full bg-[#5243E4] animate-bounce" style="animation-delay: 0ms"></span>
                <span class="w-2 h-2 rounded-full bg-[#5243E4] animate-bounce" style="animation-delay: 150ms"></span>
                <span class="w-2 h-2 rounded-full bg-[#5243E4] animate-bounce" style="animation-delay: 300ms"></span>
              </div>
            </div>
          }
        </div>

        <!-- Input Bar -->
        <div class="border-t border-gray-100 p-3 sm:p-4 bg-slate-50/50">
          <form (ngSubmit)="send()" class="flex items-end gap-2">
            <textarea
              name="message"
              [(ngModel)]="input"
              (keydown.enter)="onEnter($event)"
              rows="1"
              placeholder="Ask about your tasks... (e.g. What should I focus on first?)"
              class="flex-1 px-4 py-2.5 text-sm rounded-xl border border-gray-200 bg-white focus:border-[#5243E4] focus:ring-2 focus:ring-[#5243E4]/15 focus:outline-none resize-none transition-all"
              [disabled]="loading()"
            ></textarea>
            <button
              type="submit"
              [disabled]="loading() || !input.trim()"
              class="p-2.5 rounded-xl bg-[#5243E4] hover:bg-[#4332D4] text-white transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-button"
              title="Send"
            >
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"></path>
              </svg>
            </button>
          </form>
        </div>
      </div>
    </div>
  `,
})
export class AiAssistantComponent implements OnInit {
  aiService = inject(AiService);
  private toastService = inject(ToastService);

  @ViewChild('chatWindow') chatWindow?: ElementRef<HTMLDivElement>;

  messages = signal<UiMessage[]>([]);
  loading = signal(false);
  input = '';

  readonly suggestions = [
    'What tasks should I complete today?',
    'Which tasks are overdue?',
    'How many tasks are pending?',
    'What should I focus on first?',
    'Summarize my pending tasks.',
    'Help me organize my work.',
  ];

  private statusesFetched = false;

  providerNotConfigured() {
    const selected = this.aiService.provider();
    const status = this.aiService.providerStatuses().find((s) => s.provider === selected);
    return this.statusesFetched && status ? !status.configured : false;
  }

  selectedProviderLabel() {
    return this.aiService.provider() === 'gemini' ? 'Google Gemini' : 'Grok (xAI)';
  }

  ngOnInit(): void {
    this.aiService.fetchStatus().subscribe({
      next: (res) => {
        if (res.providers) {
          this.aiService.providerStatuses.set(res.providers);
          this.statusesFetched = true;
        }
      },
      error: () => {
        /* status is non-critical — warnings stay hidden if unavailable */
      },
    });
  }

  askSuggestion(text: string): void {
    this.input = text;
    this.send();
  }

  onEnter(event: Event): void {
    const keyboardEvent = event as KeyboardEvent;
    if (keyboardEvent.shiftKey) return; // allow Shift+Enter for newlines
    keyboardEvent.preventDefault();
    this.send();
  }

  send(): void {
    const message = this.input.trim();
    if (!message || this.loading()) return;

    // Capture history before adding the new message (backend already receives the current message)
    const history: ChatMessage[] = this.messages()
      .filter((m) => m.role !== 'error')
      .slice(-6)
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    this.input = '';
    this.messages.update((prev) => [...prev, { role: 'user', content: message }]);
    this.loading.set(true);
    this.scrollToBottom();

    this.aiService.assistant(message, history).subscribe({
      next: (res) => {
        this.loading.set(false);
        this.messages.update((prev) => [...prev, { role: 'assistant', content: res.reply }]);
        this.scrollToBottom();
      },
      error: (err) => {
        this.loading.set(false);
        const msg = this.aiService.errorMessage(err);
        this.messages.update((prev) => [...prev, { role: 'error', content: msg }]);
        this.scrollToBottom();
      },
    });
  }

  async copyMessage(content: string): Promise<void> {
    const ok = await this.aiService.copyToClipboard(content);
    this.toastService.show(ok ? 'Response copied to clipboard' : 'Copy failed', ok ? 'success' : 'error');
  }

  private scrollToBottom(): void {
    setTimeout(() => {
      const el = this.chatWindow?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    }, 50);
  }
}
