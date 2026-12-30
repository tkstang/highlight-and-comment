// What runs inside the frame of a page, before anything of the page. It says
// what is selected as numbers, and draws what it is told. What the page says
// stays as it is: a marked passage is painted by the browser, and an outline
// lies above it.
/* oxlint-disable unicorn/consistent-function-scoping -- It is sent to the frame
   as text, so nothing outside the function exists there. */

/** From here to the frame. */
export type ToPage =
  | { kind: 'marks'; marks: PaintedMark[] }
  | { kind: 'pick' }
  | { kind: 'print'; isOn: boolean }
  | { kind: 'scroll'; to: number }
  | { kind: 'deselect' }
  | { kind: 'show'; id: string };

export interface PaintedMark {
  id: string;
  /** Its color, by name. */
  look: string;
  /** Words, by the number of their characters, or a thing, by its tag's. */
  words?: [number, number];
  thing?: number;
}

export function bridge(
  key: string,
  unseen: string,
  colors: Readonly<Record<string, string>>,
): void {
  const { port1: port, port2 } = new MessageChannel();
  // The frame that holds this one is ours as well.
  window.parent.parent.postMessage({ key }, '*', [port2]);
  document.currentScript?.remove();
  const send = (kind: string, more: object = {}): void =>
    port.postMessage({ kind, ...more });

  let marks: PaintedMark[] = [];
  /** Every piece of text, and which character of the whole each one is. */
  let pieces: { node: Text; places: number[] }[] = [];
  let isPicking = false;
  let hasWords = false;

  // --- The words of the page -------------------------------------------------

  const read = (): void => {
    pieces = [];
    let text = '';
    const walker = document.createTreeWalker(document.body, 4, (node) =>
      node.parentElement?.closest(unseen) ? 2 : 1,
    );
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const places: number[] = [];
      for (let i = 0; i < node.data.length; i++) {
        const isSpace = /\s/.test(node.data.charAt(i));
        const isLeftOut = isSpace && (text === '' || text.endsWith(' '));
        places.push(isLeftOut ? -1 : text.length);
        if (!isLeftOut) text += isSpace ? ' ' : node.data.charAt(i);
      }
      pieces.push({ node, places });
    }
    send('text', { text });
  };

  const rangeOf = ([from, to]: [number, number]): Range | null => {
    let range: Range | null = null;
    for (const { node, places } of pieces) {
      const first = places.findIndex((at) => at >= from && at < to);
      if (first < 0) continue;
      const last = places.findLastIndex((at) => at >= from && at < to);
      if (!range) {
        range = document.createRange();
        range.setStart(node, first);
      }
      range.setEnd(node, last + 1);
    }
    return range;
  };

  const targetOf = ({ words, thing }: PaintedMark): Range | Element | null => {
    if (words) return rangeOf(words);
    return document.querySelector(`[data-mc="${thing}"]`);
  };
  const isSeen = (element: Element | null): boolean => {
    let box = element;
    // It has no box of its own, but what is in it can be seen.
    while (box && getComputedStyle(box).display === 'contents')
      box = box.parentElement;
    const how = { opacityProperty: true, visibilityProperty: true };
    return box?.checkVisibility(how) === true;
  };
  /** A hidden slide may sit above the visible one. */
  const boxesOf = (target: Range | Element): DOMRect[] => {
    const element =
      target instanceof Range ? target.startContainer.parentElement : target;
    if (!isSeen(element)) return [];
    return [...target.getClientRects()].filter(({ width }) => width > 0);
  };
  const rectOf = ({ left, top, right, bottom }: DOMRect) => ({
    left,
    top,
    right,
    bottom,
  });

  // --- Marks -----------------------------------------------------------------

  const above = document.createElement('mc-outlines');
  const outlines = above.attachShadow({ mode: 'closed' });
  const outline = (element: Element, look: string): void => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const line = document.createElement('div');
    line.style.cssText = `position:absolute;box-sizing:border-box;border-radius:6px;border:2px ${look};left:${left + scrollX - 4}px;top:${top + scrollY - 4}px;width:${width + 8}px;height:${height + 8}px`;
    outlines.append(line);
  };
  const draw = (pointedAt: Element | null = null): void => {
    if (!above.isConnected) document.documentElement.append(above);
    outlines.replaceChildren();
    const painted = new Map(
      Object.keys(colors).map((look) => [look, new Highlight()]),
    );
    for (const mark of marks) {
      const target = targetOf(mark);
      if (target instanceof Element) {
        if (boxesOf(target).length > 0)
          outline(target, `solid rgb(${colors[mark.look]})`);
      } else if (target) painted.get(mark.look)?.add(target);
    }
    for (const [look, highlight] of painted)
      CSS.highlights.set(`mc-${look}`, highlight);
    if (pointedAt) outline(pointedAt, `dashed rgb(${colors['active']})`);
  };

  // --- What is selected, picked or clicked -------------------------------------

  const tellSelection = (): void => {
    const selection = getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    let from = -1;
    let to = -1;
    // Reject selections that span hidden words between visible ones.
    let isHidden = false;
    let isMixed = false;
    for (const { node, places } of range && !range.collapsed ? pieces : []) {
      if (!range?.intersectsNode(node)) continue;
      if (!isSeen(node.parentElement)) {
        isHidden ||= from >= 0 && node.data.trim() !== '';
        continue;
      }
      const start = node === range.startContainer ? range.startOffset : 0;
      const end =
        node === range.endContainer ? range.endOffset : node.data.length;
      for (const at of places.slice(start, end)) {
        if (at < 0) continue;
        if (from < 0) from = at;
        isMixed ||= isHidden;
        to = at + 1;
      }
    }
    if (range && to > from && !isMixed) {
      hasWords = true;
      const rect = rectOf(range.getBoundingClientRect());
      send('selected', { from, to, rect });
    } else if (hasWords) {
      hasWords = false;
      send('nothing');
    }
  };
  let timer = 0;
  document.addEventListener('selectionchange', () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(tellSelection, 120);
  });

  /** The click target, such as a whole chart instead of one line. */
  const thingAt = (target: EventTarget | null): Element | null => {
    const element = target instanceof Element ? target : null;
    const whole = element?.closest('svg,canvas,video,picture,table,figure');
    // Without a number, the browser added it by itself.
    return (whole ?? element)?.closest('[data-mc]:not(html,body)') ?? null;
  };
  const pick = (isOn: boolean): void => {
    isPicking = isOn;
    document.documentElement.style.cursor = isOn ? 'crosshair' : '';
    draw();
  };

  const jump = (name: string): void => {
    let id = name;
    try {
      id = decodeURIComponent(name);
    } catch {
      // It is meant as it is written.
    }
    const goal =
      document.getElementById(id) ?? document.getElementsByName(id)[0];
    if (goal) goal.scrollIntoView();
    else if (id === '' || id === 'top') window.scrollTo(0, 0);
  };

  const on = <K extends keyof DocumentEventMap>(
    name: K,
    act: (event: DocumentEventMap[K]) => void,
  ): void => document.addEventListener(name, act, true);
  on('mousemove', ({ target }) => {
    if (isPicking) draw(thingAt(target));
  });
  on('mousedown', () => send('pressed'));
  on('keydown', (event) => {
    if (event.key === 'Escape') {
      if (isPicking) pick(false);
      send('escape');
    }
    if (event.key !== 'Tab' || event.shiftKey || !hasWords) return;
    event.preventDefault();
    send('tab');
  });
  on('submit', (event) => event.preventDefault());
  on('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const element = isPicking ? thingAt(target) : null;
    // Links lead nowhere, except within the page. The browser takes those for
    // another address too, in a frame like this, so the jump is made here.
    const link = target?.closest('a,area');
    if (element || link) event.preventDefault();
    if (element) {
      event.stopImmediatePropagation();
      pick(false);
      send('picked', {
        name: element.localName.toLowerCase(),
        number: Number(element.getAttribute('data-mc')),
        rect: rectOf(element.getBoundingClientRect()),
      });
      return;
    }
    if (link) {
      const href = link.getAttribute('href') ?? '';
      if (href.startsWith('#')) jump(href.slice(1));
      return;
    }
    if (getSelection()?.isCollapsed === false) return;
    const { clientX: x, clientY: y } = event;
    const isHit = (box: DOMRect): boolean =>
      x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    for (const mark of marks) {
      const place = targetOf(mark);
      const box = place && boxesOf(place).find(isHit);
      if (box) return send('opened', { id: mark.id, rect: rectOf(box) });
    }
  });
  let ticking = false;
  on('scroll', () => {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(() => {
      ticking = false;
      send('scrolled', { to: Math.round(scrollY) });
    });
  });
  window.addEventListener('resize', () => {
    if (paper.length > 0) fit();
    draw();
  });

  // --- Pages that need their script to show themselves -------------------------

  /** Rules meant for paper that are used on the screen, and what they said. */
  const paper: { media: MediaList; was: string }[] = [];
  const use = (media: MediaList): void => {
    if (!/\bprint\b/.test(media.mediaText)) return;
    paper.push({ media, was: media.mediaText });
    media.mediaText = 'all';
  };
  const useIn = (rules: CSSRuleList): void => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) use(rule.media);
      if (rule instanceof CSSGroupingRule) useIn(rule.cssRules);
    }
  };
  /** Slides are often wider than the pane. */
  const fit = (): void => {
    const { style } = document.documentElement;
    style.removeProperty('zoom');
    const { scrollWidth } = document.documentElement;
    if (scrollWidth > innerWidth) style.zoom = String(innerWidth / scrollWidth);
  };
  // Slides that fade in would count as hidden when looked at right away.
  const atOnce = new CSSStyleSheet();
  atOnce.replaceSync('*,::before,::after{transition:none!important}');
  /** The loaded styles change, not the page, so every place stays the same. */
  const print = (isOn: boolean): void => {
    const root = document.documentElement;
    document.adoptedStyleSheets = [atOnce];
    for (const { media, was } of paper.splice(0)) media.mediaText = was;
    root.style.removeProperty('zoom');
    if (!isOn) {
      root.getBoundingClientRect(); // Now, while nothing fades.
      document.adoptedStyleSheets = [];
      return;
    }
    for (const sheet of document.styleSheets) {
      if (sheet.href !== null) continue; // From the web: blocked, and empty.
      use(sheet.media);
      useIn(sheet.cssRules);
    }
    fit();
  };
  const lengthOf = (some: typeof pieces): number =>
    some.reduce((sum, { node }) => sum + node.data.trim().length, 0);
  const seen = (): number =>
    lengthOf(pieces.filter(({ node }) => isSeen(node.parentElement)));
  /** Whether a good part is hidden, and would be seen on paper. */
  const isOnPaper = (): boolean => {
    const enough = lengthOf(pieces) / 4;
    const now = seen();
    if (enough === 0 || lengthOf(pieces) - now < enough) return false;
    print(true);
    const then = seen();
    print(false);
    return then - now >= enough;
  };
  /** Estimate what might be missing with page scripts disabled. */
  const tellMissing = (): void => {
    const all = lengthOf(pieces);
    const isBuilt = all < 400 && document.querySelector('script') !== null;
    const isOffered = isOnPaper();
    if (isOffered || isBuilt || seen() * 2 < all)
      send('missing', { isOnPaper: isOffered });
  };

  port.addEventListener('message', ({ data }: MessageEvent<ToPage>) => {
    if (data.kind === 'marks') ({ marks } = data);
    if (data.kind === 'pick') pick(!isPicking);
    if (data.kind === 'print') print(data.isOn);
    if (data.kind === 'scroll') window.scrollTo(0, data.to);
    if (data.kind === 'deselect') getSelection()?.removeAllRanges();
    draw();
    if (data.kind !== 'show') return;
    const mark = marks.find(({ id }) => id === data.id);
    const target = mark && targetOf(mark);
    if (target && boxesOf(target).length === 0 && paper.length === 0) {
      print(true);
      if (boxesOf(target).length > 0) send('printed');
      else print(false);
      draw();
    }
    const [box] = target ? boxesOf(target) : [];
    if (box) window.scrollBy(0, box.top - innerHeight / 3);
    const [now] = target ? boxesOf(target) : [];
    send('opened', { id: data.id, ...(now && { rect: rectOf(now) }) });
  });
  port.start();
  document.addEventListener('DOMContentLoaded', read);
  window.addEventListener('load', () => {
    draw();
    tellMissing();
  });
}
