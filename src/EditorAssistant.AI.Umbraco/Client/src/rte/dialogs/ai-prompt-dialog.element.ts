import { UmbModalBaseElement } from '@umbraco-cms/backoffice/modal';
import { UMB_AUTH_CONTEXT } from '@umbraco-cms/backoffice/auth';
import { css, html, nothing } from '@umbraco-cms/backoffice/external/lit';
import { customElement, state } from 'lit/decorators.js';
import { client } from '../../api/client.gen.js';
import { aiService } from '../ai/ai.service.js';
import { writingActions, compareText } from '../ai/writing-actions.js';
import { insertAiContent, prepareAiContent } from '../tiptap/ai-content.js';
import type { AiInsertAction, AiPromptDialogData } from '../types/ai.types.js';

@customElement('editor-assistant-ai-prompt-dialog')
export default class AiPromptDialogElement extends UmbModalBaseElement<AiPromptDialogData, undefined> {
  @state() private _prompt = '';
  @state() private _busy = false;
  @state() private _content = '';
  @state() private _error = '';
  @state() private _includeContext = false;
  @state() private _contextHintDismissed = false;
  private _request?: AbortController;
  @state() private _action = '';
  @state() private _tone = 'Professional';
  @state() private _compare = false;
  private _source = '';

  private async _quickAction(id: string) {
    const action = writingActions.find(item => item.id === id);
    if (!action || this._busy) return;
    this._action = id;
    this._content = '';
    this._prompt = action.prompt + (id === 'tone' ? ' Requested tone: ' + this._tone + '.' : '');
    if (!this.data?.selectedText && !this._includeContext) {
      this._error = "Choose the text you'd like to work on, or turn on Include field context below your instruction. Then try the writing action again.";
      return;
    }
    await this._generate();
  }

  private _draftText() {
    const doc = new DOMParser().parseFromString(this._content, 'text/html');
    doc.querySelectorAll('p,h2,h3,h4,h5,h6,li,blockquote,br').forEach(node => node.append(doc.createTextNode('\n')));
    return doc.body.textContent?.trim() ?? '';
  }

  private async _copy() {
    try {
      await navigator.clipboard.writeText(this._draftText());
      this._error = '';
    } catch { this._error = 'We couldn’t copy the suggestions. You can still select the text in the preview and copy it manually.'; }
  }

  override disconnectedCallback() {
    this._request?.abort();
    super.disconnectedCallback();
  }

  private async _generate() {
    if (this._busy) return;
    this._error = '';
    if (!this._prompt.trim()) { this._error = 'Tell the assistant what you’d like to write or change, then select Generate.'; return; }
    if (!this.data || this.data.editor.isDestroyed) { this._error = 'This editor session has ended. Close the assistant and reopen it from your rich text field.'; return; }
    this._source = this.data.selectedText || (this._includeContext ? this.data.editor.getText() : '');
    this._busy = true;
    this._content = '';
    const request = this._request = new AbortController();
    const timer = window.setTimeout(() => request.abort('timeout'), 95000);
    try {
      const auth = await this.getContext(UMB_AUTH_CONTEXT);
      if (!auth) throw new Error('Your backoffice session is unavailable. Sign in again.');
      auth.configureClient(client);
      const result = await aiService.executePrompt({
        prompt: this._prompt.trim(),
        selectedText: this.data.selectedText,
        context: this._includeContext ? this.data.editor.getText() : undefined,
      }, request.signal);
      if (request.signal.aborted) throw new Error('The request was cancelled.');
      this._content = prepareAiContent(result, this.data.editor);
    } catch (error) {
      if (this.isConnected) this._error = request.signal.aborted
        ? 'The request took too long or was interrupted. Try generating again, or ask for a shorter response.'
        : this._friendlyError(error);
    } finally {
      window.clearTimeout(timer);
      this._busy = false;
    }
  }

  private _insert(action: AiInsertAction) {
    if (this._busy || !this.data || !this._content) return;
    try {
      insertAiContent(this.data, this._content, action);
      this._submitModal();
    } catch (error) {
      this._error = this._friendlyError(error, true);
    }
  }

  private _cancel() {
    this._request?.abort();
    this._rejectModal();
  }

  private _friendlyError(error: unknown, inserting = false) {
    const message = error instanceof Error ? error.message : '';
    if (/rich text changed/i.test(message)) return 'Your field has changed since you opened the assistant. Close and reopen it to work with the latest content.';
    if (/editor.*(available|session)/i.test(message)) return 'The editor is no longer connected. Close the assistant and reopen it from your rich text field.';
    if (/too large/i.test(message)) return 'The draft is too long to use here. Ask for a shorter response and generate again.';
    if (/unsupported|invalid content|schema/i.test(message)) return 'This draft includes formatting the field can’t use. Try generating again and ask for simple paragraphs, headings, or lists.';
    if (/empty|no content/i.test(message)) return 'The assistant returned an empty draft. Try again with a more specific instruction.';
    if (/session|sign in/i.test(message)) return 'Your sign-in session needs refreshing. Sign in to the backoffice again, then reopen the assistant.';
    if (/cannot be inserted/i.test(message)) return 'We couldn’t add the draft at this position. Try another cursor position or select the passage you want to replace.';
    if (/configure|configuration/i.test(message)) return 'The AI connection needs attention. Ask an administrator to check the provider settings in AI Assistant > Setup.';
    if (/timed out/i.test(message)) return 'The assistant took too long to respond. Try again, or ask for a shorter response.';
    if (/connection|fetch|network/i.test(message)) return 'We couldn’t reach the assistant. Check your connection and try again.';
    return inserting ? 'We couldn’t apply this draft. Check the field, then reopen the assistant and try again.'
      : 'We couldn’t generate your draft. Try again in a moment. If this continues, ask an administrator to check the AI connection.';
  }

  override render() {
    const selected = (this.data?.from ?? 0) !== (this.data?.to ?? 0);
    const actionIcons: Record<string, string> = {
      spelling: 'icon-check', clarity: 'icon-edit', shorten: 'icon-navigation-bottom',
      expand: 'icon-add', tone: 'icon-quote', seo: 'icon-search', accessibility: 'icon-eye',
    };
    return html`
      <umb-body-layout headline="AI Assistant" main-no-padding>
        <div class="body">
          <div class="intro">
            <span class="intro-icon"><umb-icon name="icon-editor-assistant-ai" aria-hidden="true"></umb-icon></span>
            <div class="intro-copy"><span class="eyebrow">YOUR WRITING WORKSPACE</span><h2>Turn your ideas into polished content</h2><p>Choose a writing action or give your own instruction. Review every change before applying it.</p></div>
            <span class="source-badge"><umb-icon name="icon-document" aria-hidden="true"></umb-icon>${selected ? 'Selection captured' : 'Working with this field'}</span>
          </div>
          <div class="workspace">
            <section class="composer" aria-labelledby="instruction-heading">
              <div class="section-heading"><span class="step"><umb-icon name="icon-edit" aria-hidden="true"></umb-icon></span><div><h3 id="instruction-heading">Compose your request</h3><p class="section-description">Start with a shortcut or write your own brief.</p></div></div>
              <div class="tools-panel">
              <span class="tools-label">QUICK ACTIONS <span>Generate from your source text</span></span>
              <div class="quick-actions" aria-label="Writing actions">
                ${writingActions.map(action => html`<button type="button" aria-pressed=${this._action === action.id} ?disabled=${this._busy} @click=${() => this._quickAction(action.id)}><umb-icon name=${actionIcons[action.id]} aria-hidden="true"></umb-icon><span>${action.label}</span></button>`)}
              </div>
              <div class="tone-row"><label class="prompt-label" for="ai-tone"><umb-icon name="icon-quote" aria-hidden="true"></umb-icon>Writing tone</label>
              <select id="ai-tone" .value=${this._tone} ?disabled=${this._busy} @change=${(event: Event) => { this._tone = (event.target as HTMLSelectElement).value; }}>
                <option>Professional</option><option>Friendly</option><option>Conversational</option><option>Formal</option>
              </select></div>
              <p class="tone-help">Applies when you choose Change tone.</p>
              </div>
              <div class="prompt-heading"><label for="ai-prompt" class="prompt-label">Your instruction</label><span>Be specific for better results</span></div>
              <div class="prompt-surface">
                <textarea id="ai-prompt" rows="4" maxlength="8000" aria-describedby="prompt-help"
                placeholder="Describe what you have in mind…&#10;&#10;For example: Make this introduction clearer and more engaging. Keep it under 100 words."
                .value=${this._prompt} ?disabled=${this._busy}
                @input=${(event: Event) => { this._prompt = (event.target as HTMLTextAreaElement).value; this._content = ''; }}></textarea>
              <div class="prompt-meta"><span><umb-icon name="icon-editor-assistant-ai" aria-hidden="true"></umb-icon>Describe the goal, audience, and length</span><span>${this._prompt.length.toLocaleString()} / 8,000</span></div>
              </div>
              <p id="prompt-help" class="prompt-help">Rewriting existing content? Select a passage first or include the field text below.</p>
              ${this.data?.selectedText ? html`<details class="selection-card"><summary><umb-icon name="icon-document" aria-hidden="true"></umb-icon>Selected text</summary><p class="selection">${this.data.selectedText}</p></details>` : ''}
              <div class="context-card">
                <label class="context"><input type="checkbox" aria-describedby="ai-context-hint" ?checked=${this._includeContext} ?disabled=${this._busy}
                  @change=${(event: Event) => { this._includeContext = (event.target as HTMLInputElement).checked; this._content = ''; }} />
                  <span><strong>Include field context</strong><small>Use this field's existing text to guide the result.</small></span></label>
                <span class="context-help" @mouseenter=${() => { this._contextHintDismissed = false; }}>
                  <button type="button" class="context-help-button" aria-label="About field context" aria-describedby="ai-context-hint"
                    @focus=${() => { this._contextHintDismissed = false; }}
                    @keydown=${(event: KeyboardEvent) => { if (event.key === 'Escape') { this._contextHintDismissed = true; event.stopPropagation(); } }}>
                    <umb-icon name="icon-info" aria-hidden="true"></umb-icon>
                  </button>
                  <span id="ai-context-hint" class="context-tooltip" role="tooltip" ?hidden=${this._contextHintDismissed}>Sends this field's text to AI to help match its topic and tone.</span>
                </span>
              </div>
              <p class="hint"><umb-icon name="icon-info" aria-hidden="true"></umb-icon><span>Your prompt, selected text, and any context you include are sent to your AI provider.</span></p>
            </section>
            <section class="preview" aria-labelledby="preview-heading">
              <div class="section-heading"><span class="step"><umb-icon name="icon-document" aria-hidden="true"></umb-icon></span><div><h3 id="preview-heading">Review your draft</h3><p class="section-description">Your content stays unchanged until you apply it.</p></div><span class="draft-status" role="status">${this._busy ? 'Generating' : this._content ? 'Ready to review' : 'Preview'}</span></div>
              ${this._content ? html`
                <p class="preview-caption">${this._action === 'seo' ? 'Copy these suggestions into your SEO fields after reviewing them.' : 'Check the wording and formatting before inserting.'}</p>
                ${this._source && this._action !== 'seo' ? html`<label class="context"><input type="checkbox" .checked=${this._compare} @change=${(event: Event) => { this._compare = (event.target as HTMLInputElement).checked; }} />Compare text changes</label>` : ''}
                ${this._compare && this._source && this._action !== 'seo' ? html`<div class="comparison"><p>Removed text is struck through; additions are underlined. Formatting changes appear in the preview below.</p>${compareText(this._source, this._draftText()).map(part => part.kind === 'removed' ? html`<del>${part.text}</del>` : part.kind === 'added' ? html`<ins>${part.text}</ins>` : part.text)}</div>` : ''}
                <iframe title="Generated content preview" sandbox="" .srcdoc=${`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{font:16px system-ui;line-height:1.6;padding:12px;color:#222;overflow-wrap:anywhere}a{pointer-events:none}</style></head><body>${this._content}</body></html>`}></iframe>
              ` : this._busy ? html`
                <div class="preview-empty loading" role="status"><uui-loader></uui-loader><strong>Creating your draft...</strong><p>Your suggestion will appear here.</p></div>
              ` : html`
                <div class="preview-empty"><span class="preview-icon"><umb-icon name="icon-editor-assistant-ai" aria-hidden="true"></umb-icon></span><strong>Your next draft starts here</strong><p>Choose a quick action or write an instruction,<br />then select Generate to see the result.</p><span class="empty-note"><umb-icon name="icon-check" aria-hidden="true"></umb-icon>You're in control of every change</span></div>
              `}
            </section>
          </div>
        </div>
        <div slot="actions">
          ${this._error ? html`<div class="error" role="alert" aria-atomic="true"><umb-icon name="icon-alert" aria-hidden="true"></umb-icon><div><strong>Let’s try that again</strong><p id="ai-generation-error" tabindex="0">${this._error}</p></div><button type="button" class="dismiss-error" aria-label="Dismiss message" @click=${() => { this._error = ''; }}><umb-icon name="icon-wrong" aria-hidden="true"></umb-icon></button></div>` : ''}

          <uui-button class="cancel-action" label="Cancel" @click=${this._cancel}><umb-icon name="icon-wrong" aria-hidden="true"></umb-icon>Cancel</uui-button>
          <uui-button aria-describedby=${this._error ? 'ai-generation-error' : nothing} look=${this._content ? 'secondary' : 'primary'} label=${this._content ? 'Regenerate' : 'Generate'}
            ?disabled=${this._busy} @click=${this._generate}><umb-icon name=${this._content ? 'icon-refresh' : 'icon-editor-assistant-ai'} aria-hidden="true"></umb-icon>${this._content ? 'Regenerate' : 'Generate'}</uui-button>
          ${this._content && this._action === 'seo' ? html`<uui-button look="primary" label="Copy SEO suggestions" @click=${this._copy}>Copy SEO suggestions</uui-button>` : ''}
          ${this._content && this._action !== 'seo' ? html`
            <uui-button look="primary" color="positive" ?disabled=${this._busy}
              label=${selected ? 'Insert after selected text' : 'Insert'} @click=${() => this._insert('insert')}>
              <umb-icon name="icon-add" aria-hidden="true"></umb-icon>${selected ? 'Insert after selected text' : 'Insert'}
            </uui-button>
            <uui-button look="primary" ?disabled=${this._busy} label=${selected ? 'Replace selected text' : 'Replace all content'}
              @click=${() => this._insert('replace')}><umb-icon name="icon-edit" aria-hidden="true"></umb-icon>${selected ? 'Replace selected text' : 'Replace all content'}</uui-button>` : ''}
        </div>
      </umb-body-layout>`;
  }

  static override styles = css`
    :host { display: block; width:min(1360px,calc(100vw - 40px)); height:min(860px,calc(100dvh - 40px)); min-width:0; container-type:inline-size; --umb-header-layout-height:56px; --accent: var(--uui-color-interactive); --tint: color-mix(in srgb, var(--accent) 7%, var(--uui-color-surface)); }
    umb-body-layout { height:100%; min-height:0; }
    * { box-sizing: border-box; }
    .tools-panel { padding:12px; margin-bottom:16px; border:1px solid var(--uui-color-border); border-radius:12px; background:var(--uui-color-surface-alt); }
    .tools-label { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; margin-bottom:12px; font-size:10px; font-weight:700; letter-spacing:.08em; color:var(--uui-color-text-alt); }
    .tools-label span { font-size:11px; font-weight:400; letter-spacing:0; }
    .quick-actions { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; margin-bottom:12px; }
    .quick-actions button, select { font:inherit; font-size:12px; border:1px solid var(--uui-color-border); border-radius:8px; color:var(--uui-color-text); background:var(--uui-color-surface); }
    .quick-actions button { display:flex; align-items:center; gap:7px; min-height:36px; padding:8px; text-align:left; cursor:pointer; transition:background .15s,border-color .15s; }
    .quick-actions button umb-icon { color:var(--uui-color-text-alt); }
    .quick-actions button:hover:not(:disabled), .quick-actions button[aria-pressed=true] { background:var(--tint); border-color:var(--accent); color:var(--accent); }
    .quick-actions button[aria-pressed=true] umb-icon { color:var(--accent); }
    button:focus-visible, select:focus-visible { outline:2px solid var(--uui-color-focus); outline-offset:3px; }
    button:disabled, select:disabled { opacity:.55; cursor:default; }
    .tone-row { display:flex; align-items:center; justify-content:space-between; gap:12px; padding-top:14px; border-top:1px solid var(--uui-color-border); }
    .tone-row .prompt-label { display:flex; align-items:center; gap:8px; margin:0; font-size:12px; }
    select { min-width:140px; padding:9px 12px; }
    .tone-help { margin:8px 0 0; color:var(--uui-color-text-alt); font-size:11px; }
    .intro-copy { flex:1; min-width:0; }
    .eyebrow { display:block; color:var(--accent); font-size:10px; letter-spacing:.12em; font-weight:700; margin-bottom:8px; }
    .source-badge { display:inline-flex; align-items:center; gap:7px; padding:8px 11px; border:1px solid var(--uui-color-border); border-radius:20px; font-size:11px; color:var(--uui-color-text-alt); background:var(--uui-color-surface); }
    .section-description { margin:5px 0 0; font-size:11px; line-height:1.5; color:var(--uui-color-text-alt); }
    .draft-status { margin-left:auto; padding:5px 8px; background:var(--uui-color-surface-alt); border-radius:6px; font-size:10px; color:var(--uui-color-text-alt); white-space:nowrap; }
    .prompt-heading { display:flex; justify-content:space-between; align-items:baseline; gap:8px; }
    .prompt-heading > span { font-size:10px; color:var(--uui-color-text-alt); }
    .prompt-surface { overflow:hidden; border:1px solid var(--uui-color-border-emphasis,var(--uui-color-border)); border-radius:12px; background:var(--uui-color-surface); box-shadow:0 2px 6px #00000004; }
    .prompt-surface:focus-within { border-color:var(--accent); outline:2px solid var(--uui-color-focus); outline-offset:2px; }
    .prompt-surface textarea { border:0; border-radius:0; min-height:112px; max-height:240px; padding:12px; background:transparent; }
    .prompt-surface textarea:focus-visible { outline:none; }
    .prompt-meta { display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px; padding:10px 14px; background:var(--uui-color-surface-alt); color:var(--uui-color-text-alt); font-size:10px; border-top:1px solid var(--uui-color-border); }
    .prompt-meta > span:first-child { display:inline-flex; align-items:center; gap:6px; }
    .prompt-meta umb-icon { font-size:13px; }
    .context strong { display:block; font-size:12px; font-weight:600; }
    .context small { display:block; margin-top:3px; font-size:11px; color:var(--uui-color-text-alt); }
    .empty-note { display:inline-flex; align-items:center; gap:6px; margin-top:24px; font-size:10px; color:var(--uui-color-text-alt); }
    .comparison { white-space:pre-wrap; max-height:260px; overflow:auto; padding:12px; line-height:1.6; border:1px solid var(--uui-color-border); margin:12px 0; }
    .comparison p { font-size:12px; white-space:normal; }
    del { background:#ffe0e0; color:#712020; } ins { background:#dbf5df; color:#154b23; }
    .body { padding: 18px; background: var(--uui-color-surface-alt); }
    .intro { display: flex; flex-wrap:wrap; align-items: center; gap: 12px; margin-bottom: 16px; }
    .intro-icon { display: grid; place-items: center; width: 48px; height: 48px; border: 1px solid color-mix(in srgb, var(--accent) 15%, var(--uui-color-border)); border-radius: 14px; background: var(--tint); color: var(--accent); flex-shrink: 0; }
    .intro-icon umb-icon { font-size: 25px; }
    h2 { margin: 0 0 6px; font-size: 19px; letter-spacing: -.02em; }
    .intro p { margin: 0; color: var(--uui-color-text-alt); font-size: 13px; line-height: 1.6; }
    .workspace { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 16px; align-items: stretch; }
    .composer, .preview { min-width: 0; padding: 18px; border: 1px solid var(--uui-color-border); border-radius: 12px; background: var(--uui-color-surface); box-shadow:0 4px 20px #00000003; }
    .preview { display: flex; flex-direction: column; }
    .section-heading { display: flex; align-items: center; gap: 9px; margin-bottom: 14px; }
    .step { display: grid; place-items: center; width: 36px; height: 36px; flex-shrink:0; border-radius: 10px; background: var(--tint); color: var(--accent); }
    .preview .step { color: var(--uui-color-positive); background: color-mix(in srgb, var(--uui-color-positive) 9%, var(--uui-color-surface)); }
    h3 { margin: 0; font-size: 15px; }
    .prompt-label { display: block; margin-bottom: 10px; font-size: 13px; font-weight: 600; line-height: 1.5; }
    textarea { display: block; width: 100%; min-height: 150px; resize: vertical; padding: 14px; font: inherit; font-size: 14px; line-height: 1.6; color: var(--uui-color-text); background: var(--uui-color-surface); border: 1px solid var(--uui-color-border-emphasis, var(--uui-color-border)); border-radius: 8px; }
    textarea::placeholder { color: var(--uui-color-text-alt); opacity: .8; }
    textarea:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid var(--uui-color-focus); outline-offset: 3px; }
    textarea:disabled { opacity: .65; }
    .prompt-help { margin: 8px 0 18px; color: var(--uui-color-text-alt); font-size: 11px; line-height: 1.5; }
    umb-icon { flex-shrink: 0; font-size: 16px; }
    .selection-card { margin-bottom: 14px; padding: 12px; border: 1px solid var(--uui-color-border); border-radius: 8px; }
    summary { cursor: pointer; font-size: 12px; font-weight: 600; }
    summary umb-icon, uui-button umb-icon { vertical-align: -3px; margin-right: 6px; }
    .selection { white-space: pre-wrap; max-height: 120px; overflow: auto; margin: 12px 0 0; font-size: 12px; line-height: 1.6; color: var(--uui-color-text-alt); }
    .context-card { position: relative; display: flex; align-items: flex-start; gap: 8px; padding: 14px; background: var(--uui-color-surface-alt); border: 1px solid var(--uui-color-border); border-radius: 8px; }
    .context { flex: 1; min-width: 0; display: grid; grid-template-columns: 16px minmax(0, 1fr); align-items: start; gap: 8px; cursor: pointer; font-size: 12px; line-height: 1.6; }
    .context input { width: 16px; height: 16px; margin: 2px 0 0; accent-color: var(--accent); }
    .context-help { flex-shrink: 0; }
    .context-help-button { display: grid; place-items: center; width: 24px; height: 24px; padding: 0; margin-top: -2px; border: 0; border-radius: 4px; background: transparent; color: var(--uui-color-text-alt); cursor: help; }
    .context-help-button:hover { color: var(--accent); background: var(--tint); }
    .context-help-button:focus-visible { outline: 2px solid var(--uui-color-focus); outline-offset: 2px; }
    .context-tooltip { position: absolute; z-index: 10; top: calc(100% - 4px); right: 8px; width: min(280px, calc(100vw - 80px)); padding: 12px; border: 1px solid var(--uui-color-border); border-radius: 8px; background: var(--uui-color-surface); color: var(--uui-color-text); font-size: 12px; line-height: 1.6; box-shadow: 0 4px 16px #0002; visibility: hidden; }
    .context-help:hover .context-tooltip, .context-help:focus-within .context-tooltip { visibility: visible; }
    .context-tooltip[hidden] { display: none; }
    .hint { display: flex; align-items: flex-start; gap: 8px; color: var(--uui-color-text-alt); font-size: 11px; line-height: 1.6; margin: 16px 0 0; }
    .hint umb-icon { margin-top: 2px; }
    .error { position:absolute; z-index:30; right:0; bottom:calc(100% + 12px); width:100%; display:flex; align-items:flex-start; gap:12px; margin:0; padding:14px 16px; border-radius:10px; border:1px solid var(--uui-color-danger, #a51b29); border-left-width:4px; color:var(--uui-color-text, #1b1b1b); background:var(--uui-color-surface, #fff); box-shadow:0 8px 28px #0003; font-size:13px; line-height:1.6; overflow-wrap:anywhere; }
    .error > div { flex:1; min-width:0; }
    .error strong { display:block; font-weight:600; }
    .error p { margin:3px 0 0; max-height:min(120px,25dvh); overflow:auto; }
    .dismiss-error { display:grid; place-items:center; flex-shrink:0; width:32px; height:32px; padding:0; border:1px solid var(--uui-color-border); border-radius:4px; background:var(--uui-color-surface, #fff); color:var(--uui-color-text, #1b1b1b); cursor:pointer; }
    .dismiss-error:hover { background:var(--uui-color-surface-alt); }
    .error > umb-icon { display:grid; place-items:center; width:28px; height:28px; border-radius:50%; background:var(--uui-color-danger, #a51b29); color:var(--uui-color-danger-contrast, #fff); font-size:20px; }
    .preview-caption { margin: -8px 0 14px; color: var(--uui-color-text-alt); font-size: 12px; line-height: 1.6; }
    iframe { display: block; width: 100%; height: 340px; flex: 1; min-height: 280px; border: 1px solid var(--uui-color-border); border-radius: 8px; background: white; }
    .preview-empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 300px; padding: 24px; border: 1px dashed var(--uui-color-border); border-radius: 8px; text-align: center; background: var(--uui-color-surface-alt); }
    .preview-icon { display: grid; place-items: center; width: 56px; height: 56px; border-radius: 16px; background: var(--tint); color: var(--accent); margin-bottom: 16px; }
    .preview-icon umb-icon { font-size: 26px; }
    .preview-empty strong { font-size: 14px; } .preview-empty p { margin: 10px 0 0; color: var(--uui-color-text-alt); font-size: 12px; line-height: 1.8; }
    .loading uui-loader { font-size: 28px; margin-bottom: 18px; }
    [slot=actions] { position: relative; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; width:calc(100cqw - var(--uui-size-layout-1, 24px) - var(--uui-size-layout-1, 24px)); min-width:0; flex-shrink:0; }
    .cancel-action { margin-right: auto; }
    @container (max-width: 900px) { .quick-actions { grid-template-columns:repeat(2,minmax(0,1fr)); } .tools-label span { display:none; } .source-badge { display:none; } }
    @container (max-width: 700px) { .workspace { grid-template-columns: 1fr; } .preview-empty { min-height: 180px; } iframe { flex:auto; height:320px; min-height:200px; } .quick-actions { grid-template-columns:repeat(3,minmax(0,1fr)); } }
    @container (max-width: 460px) { .body { padding: 12px; } .composer, .preview { padding: 12px; } .intro { align-items: flex-start; } .intro-icon { display:none; } .eyebrow { display:none; } .tools-panel { padding:10px; } .quick-actions { grid-template-columns:repeat(2,minmax(0,1fr)); } .quick-actions button { padding:8px; font-size:11px; } .prompt-heading > span { display:none; } .tone-row { flex-wrap:wrap; } .tone-row select { flex:1; min-width:0; } h2 { font-size: 17px; } [slot=actions] { gap:6px; } .cancel-action { margin-right:0; } }
    @media (max-width: 600px) { :host { width:calc(100vw - 16px); height:calc(100dvh - 16px); } }
    @media (max-height: 800px) { .intro { margin-bottom:12px; } .intro p, .eyebrow { display:none; } .intro-icon { width:36px; height:36px; border-radius:10px; } h2 { font-size:17px; } .body { padding:12px; } .composer, .preview { padding:14px; } .section-description, .tone-help { display:none; } .prompt-help { margin-bottom:10px; } .context-card { padding:10px; } .hint { margin-top:10px; } .preview-empty { min-height:220px; } }
    @media (prefers-reduced-motion: reduce) { .quick-actions button { transition:none; } }
  `;
}
