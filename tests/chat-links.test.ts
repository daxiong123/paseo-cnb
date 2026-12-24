import assert from "node:assert/strict";
import { test } from "node:test";
import { bindChatLinks } from "../client/web.ts";
import type { CnbLink } from "../shared/links.ts";

const root = "https://cnb.cool/org/team/project/-/";
const issue = root + "issues/12345678901234567890?view=comments#comment-7";
const pr = root + "pulls/495";

// A small parent chain models the two Markdown renderers. Each node supplies
// the selector it actually matches, including the pane and message boundaries.
class ElementStub {
  parent?: ElementStub;
  selector: string;
  attrs: Record<string, string>;
  handlers = new Set<(event: object) => void>();
  constructor(selector: string, parent?: ElementStub, attrs: Record<string, string> = {}) {
    this.selector = selector;
    this.parent = parent;
    this.attrs = attrs;
  }
  getAttribute(key: string) { return this.attrs[key] ?? null; }
  closest(selectors: string): ElementStub | null {
    return selectors.split(", ").includes(this.selector) ? this : this.parent?.closest(selectors) ?? null;
  }
  addEventListener(type: string, handler: (event: object) => void, capture: boolean) {
    assert.equal(type, "click");
    assert.equal(capture, true);
    this.handlers.add(handler);
  }
  removeEventListener(type: string, handler: (event: object) => void, capture: boolean) {
    assert.equal(type, "click");
    assert.equal(capture, true);
    this.handlers.delete(handler);
  }
  click(target: ElementStub | null, options: Record<string, unknown> = {}) {
    const actions: string[] = [];
    const event = {
      target, button: 0, isTrusted: true, defaultPrevented: false, ...options,
      preventDefault() { actions.push("prevent"); this.defaultPrevented = true; },
      stopPropagation() { actions.push("stop"); },
    };
    for (const handler of this.handlers) handler(event);
    return actions;
  }
}

function chat() {
  const pane = new ElementStub('[data-testid^="workspace-pane-"]');
  const anchor = new ElementStub("composer", pane);
  const scroll = new ElementStub('[data-testid="agent-chat-scroll"]', pane);
  const message = new ElementStub('[data-testid="assistant-message"]', scroll);
  const better = new ElementStub("[data-bctlkind]", scroll, { "data-bctlkind": "assistant_message", "data-bctlagent": "one" });
  const opened: CnbLink[] = [];
  const listen = () => bindChatLinks("web", anchor, "one", link => opened.push(link));
  return { pane, anchor, scroll, message, better, opened, listen };
}
const hyperlink = (parent: ElementStub, href: string) => new ElementStub("a[href]", parent, { href });
const label = (parent: ElementStub, href: string) =>
  new ElementStub("span", new ElementStub("[data-bclinkhref]", parent, { "data-bclinkhref": href }));

test("direct click routes both kinds from Better Paseo and native messages, even after a new row is mounted", () => {
  const { pane, scroll, message, better, opened, listen } = chat();
  const stop = listen();
  const accepted = ["prevent", "stop"];
  assert.deepEqual(pane.click(label(better, pr)), accepted);
  assert.deepEqual(pane.click(hyperlink(message, issue)), accepted);
  const next = new ElementStub('[data-testid="assistant-message"]', scroll);
  assert.deepEqual(pane.click(hyperlink(next, pr)), accepted);
  better.attrs["data-bctlkind"] = "user_message";
  assert.deepEqual(pane.click(label(better, issue)), accepted);
  const expectedPr = { repository: "org/team/project", resource: "pulls", number: "495" };
  const expectedIssue = { repository: "org/team/project", resource: "issues", number: "12345678901234567890" };
  assert.deepEqual(opened, [expectedPr, expectedIssue, expectedPr, expectedIssue]);
  stop?.();
});

test("a URL displayed as plain text in a user message is not a clickable link", () => {
  const { pane, scroll, opened, listen } = chat();
  const stop = listen();
  const own = new ElementStub('[data-testid="user-message"]', scroll);
  const text = Object.assign(new ElementStub('[data-message-text="true"]', own), { textContent: issue });
  assert.deepEqual(pane.click(text), []);
  assert.deepEqual(opened, []);
  stop?.();
});

test("preserves external, modified, untrusted, non-message and unsupported clicks", () => {
  const { pane, scroll, message, better, opened, listen } = chat();
  listen();
  for (const options of [{ metaKey: true }, { altKey: true }, { shiftKey: true }, { ctrlKey: true },
    { button: 1 }, { button: 2 }, { defaultPrevented: true }, { isTrusted: false }]) {
    assert.deepEqual(pane.click(label(better, issue), options), []);
  }
  for (const url of [root + "tree/main", pr + "/diff", "https://example.org", issue.replace("cnb.cool", "cnb.cool.invalid")]) {
    assert.deepEqual(pane.click(hyperlink(message, url)), []);
    assert.deepEqual(pane.click(label(better, url)), []);
  }
  const download = hyperlink(message, pr);
  download.attrs.download = "";
  for (const target of [null, download, message, hyperlink(scroll, issue), hyperlink(pane, pr),
    label(new ElementStub("hover-card", pane), pr), hyperlink(new ElementStub('[data-testid="user-message"]', pane), pr)]) {
    assert.deepEqual(pane.click(target), []);
  }
  better.attrs["data-bctlkind"] = "tool_call";
  assert.deepEqual(pane.click(label(better, pr)), []);
  assert.deepEqual(opened, []);
});

test("only the owning chat handles a click and cleanup restores the host interaction", () => {
  const { pane, anchor, message, better, opened, listen } = chat();
  const other = chat();
  const target = hyperlink(message, issue);
  assert.equal(bindChatLinks("ios", anchor, "one", () => assert.fail("native click")), undefined);
  assert.equal(bindChatLinks("android", anchor, "one", () => assert.fail("native click")), undefined);
  assert.deepEqual(pane.click(target), []);
  const stop = listen();
  better.attrs["data-bctlagent"] = "other";
  assert.deepEqual(pane.click(label(better, pr)), []);
  assert.deepEqual(pane.click(hyperlink(other.message, pr)), []);
  assert.deepEqual(opened, []);
  stop?.();
  assert.equal(pane.handlers.size, 0);
  assert.deepEqual(pane.click(target), []);
  const again = listen();
  assert.deepEqual(pane.click(target), ["prevent", "stop"]);
  assert.equal(opened.length, 1);
  again?.();
});
