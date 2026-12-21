import { PreparedMarkdown, normalizeMarkdown, markdownImageTargets as imageTargets, splitMarkdownDiagrams, rewriteMarkdownImageTargets } from './generated-entry';

export { normalizeMarkdown, splitMarkdownDiagrams, rewriteMarkdownImageTargets };
export function markdownImageTargets(value: string): string { return imageTargets(value); }

export interface PreparedMarkdownPart {
  type: 'markdown' | 'mermaid' | 'svg';
  content: string;
  source: string;
  start: number;
}
export interface PreparedMarkdownView {
  revision: number;
  rewriteRevision: number;
  parts: PreparedMarkdownPart[];
  imageTargets: string[];
}

/** A mounted view owns one native slot, replacing streaming/rewrite revisions. */
export class NativePreparedMarkdown {
  private readonly native = new PreparedMarkdown();
  private revision = 0;
  private rewriteRevision = 0;
  private rewriteKey = '{}';
  private currentView?: PreparedMarkdownView;
  private input?: { content: string; diagrams: boolean; identity: string };

  prepare(content: string, diagrams: boolean, identity: string): PreparedMarkdownView {
    this.input = { content, diagrams, identity };
    this.rewriteRevision = 0;
    this.rewriteKey = '{}';
    this.currentView = JSON.parse(this.native.prepare(content, diagrams, ++this.revision, identity)) as PreparedMarkdownView;
    return this.currentView;
  }
  rewrite(view: PreparedMarkdownView, replacements: Readonly<Record<string, string>>): PreparedMarkdownView {
    const key = JSON.stringify(replacements);
    if (key === this.rewriteKey && this.currentView?.revision === view.revision) return this.currentView;
    let result = this.native.rewriteImages(view.revision, ++this.rewriteRevision, key);
    // Bounded native retention can evict a mounted, offscreen view. Reacquire
    // only on a content/rewrite edit, never on a visual update.
    if (result === 'null' && this.input) {
      const { content, diagrams, identity } = this.input;
      view = this.prepare(content, diagrams, identity);
      result = this.native.rewriteImages(view.revision, ++this.rewriteRevision, key);
    }
    this.rewriteKey = key;
    this.currentView = result === 'null' ? { ...view, parts: view.parts.map(part => part.type === 'markdown'
      ? { ...part, content: rewriteMarkdownImageTargets(part.content, key) } : part) }
      : JSON.parse(result) as PreparedMarkdownView;
    return this.currentView;
  }
  dispose(): void { this.native.dispose(); this.native.uniffiDestroy(); this.input = undefined; this.currentView = undefined; }
}
