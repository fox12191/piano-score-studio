import { numberedPages } from './jianpu.js';
import { scoreWithTitle } from './score.js';

const sheetOptions = {
  backend: 'svg',
  autoBeam: true,
  autoResize: false,
  disableCursor: true,
  drawTitle: false,
  drawPartNames: false,
  drawPartAbbreviations: false,
  drawCredits: false,
  drawComposer: false,
  drawLyricist: false,
  stretchLastSystemLine: true,
  drawingParameters: 'compacttight', newSystemFromXML: true,
};

export function createStaffRenderer(Renderer, host, layout, options = {}) {
  const classic = layout === 'classic';
  const classicOptions = {
    drawingParameters: 'default', drawTitle: true, drawSubtitle: false, drawCredits: true,
    drawComposer: true, drawMeasureNumbers: true, drawMeasureNumbersOnlyAtSystemStart: true, newSystemFromNewPageInXML: true,
  };
  const renderer = new Renderer(host, { ...sheetOptions, ...(classic ? classicOptions : {}), ...options });
  if (classic) {
    Object.assign(renderer.EngravingRules, {
      MinimumDistanceBetweenSystems: 4, MinSkyBottomDistBetweenSystems: 3, BetweenStaffDistance: 4,
      StaffDistance: 6, TitleTopDistance: 3, PageTopMargin: 3, PageBottomMargin: 3,
    });
  }
  return renderer;
}

export class SheetView {
  constructor(surface, viewport, marker) {
    this.surface = surface;
    this.viewport = viewport;
    this.marker = marker;
    this.observer = new ResizeObserver(() => {
      cancelAnimationFrame(this.resize);
      this.resize = requestAnimationFrame(() => this.reflow());
    });
    this.observer.observe(surface);
  }

  reflow(force = false) {
    const width = this.surface.clientWidth;
    if (!width || (!force && width === this.width)) return;
    this.width = width;
    if (this.numbered) this.drawNumbered();
    else if (this.renderer) {
      this.setZoom(this.renderer);
      this.renderer.render();
      this.markStaffNotes();
    }
    this.positionMarker(false);
  }

  setZoom(renderer) {
    const classic = this.layout === 'classic';
    const fullscreen = document.documentElement.hasAttribute('data-score-fullscreen');
    const fitted = this.surface.clientWidth / (classic ? 1095 : fullscreen ? 1050 : 670);
    renderer.Zoom = Math.min(fullscreen ? 1.24 : 1, Math.max(classic ? .5 : .67, fitted)) * (this.zoom || 1);
  }

  async render({ xml, parsed, title, zoom, layout }) {
    this.zoom = zoom;
    this.layout = layout;
    const { OpenSheetMusicDisplay } = await import('opensheetmusicdisplay');
    const page = document.createElement('div');
    page.className = 'sheet-page';
    Object.assign(page.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '0' });
    this.surface.append(page);
    const renderer = createStaffRenderer(OpenSheetMusicDisplay, page, layout);
    try {
      await renderer.load(layout === 'classic' ? scoreWithTitle(xml, parsed, title) : xml);
      this.width = this.surface.clientWidth;
      this.setZoom(renderer);
      renderer.render();
      if (!page.querySelector('svg')) throw new Error('乐谱排版失败。请尝试用制谱软件重新导出 MusicXML。');
    } catch (error) {
      renderer.clear();
      page.remove();
      throw error;
    }
    this.renderer?.clear();
    this.page?.remove();
    this.surface.querySelector('.sheet-loading')?.remove();
    this.page = page;
    this.renderer = renderer;
    this.parsed = parsed;
    this.numbered = null;
    this.markStaffNotes();
    page.removeAttribute('style');
    this.viewport.scrollTop = 0;
    this.highlight(null);
  }

  markStaffNotes() {
    this.staffRegions = [];
    const pageCanvases = new Map(this.renderer.Drawer.Backends.map((backend) => [backend.graphicalMusicPage, backend.getCanvas()]));
    for (const [bar, measures] of this.renderer.GraphicSheet.MeasureList.entries()) {
      const symbols = this.parsed.bars[bar]?.symbols;
      if (!symbols || !measures) continue;
      const assigned = new Map();
      for (const [staffIndex, measure] of measures.entries()) {
        const stave = measure.getVFStave();
        const canvas = pageCanvases.get(measure.ParentStaffLine?.ParentMusicSystem?.Parent);
        const svg = canvas instanceof SVGSVGElement ? canvas : canvas?.querySelector('svg');
        const anchors = [];
        if (svg && this.page.contains(svg) && stave.getWidth() > 0) {
          this.staffRegions.push({
            svg, bar, staff: staffIndex + 1, anchors,
            left: stave.getX(), right: stave.getX() + stave.getWidth(),
            start: stave.getNoteStartX(), end: stave.getNoteEndX(),
            top: stave.getYForLine(0), bottom: stave.getYForLine(4),
          });
        }
        for (const entry of measure.staffEntries) {
          const offset = entry.relInMeasureTimestamp.RealValue * 4;
          if (entry.graphicalVoiceEntries.length) anchors.push({ offset, x: this.renderer.Drawer.calculatePixelDistance(entry.PositionAndShape.AbsolutePosition.x) });
          for (const voice of entry.graphicalVoiceEntries) {
            for (const note of voice.notes) {
              const source = note.sourceNote;
              if (!source.PrintObject || source.sharesNoteheadWithVisibleUnisonNote()) continue;
              // OSMD numbers C4 as 48 and returns all of a chord's heads in VexFlow order.
              const pitch = source.Pitch ? source.Pitch.getHalfTone() + 12 : null;
              const head = note.getNoteheadSVGs()?.[note.vfnoteIndex];
              if (!head || !this.page.contains(head)) continue;
              const matches = symbols.filter((symbol) => symbol.staff === staffIndex + 1 &&
                symbol.pitch === pitch && symbol.grace === Boolean(source.IsGraceNote) &&
                Math.abs(symbol.offset - offset) < 1e-4);
              const inVoice = matches.filter((symbol) => Number(symbol.voice) === source.ParentVoiceEntry.ParentVoice.VoiceId);
              const symbol = matches.length === 1 ? matches[0] : inVoice.length === 1 ? inVoice[0] : null;
              if (symbol) assigned.set(head, assigned.has(head) ? null : symbol);
            }
          }
        }
      }
      for (const [head, symbol] of assigned) {
        if (!symbol) continue;
        head.dataset.noteBar = bar;
        head.dataset.noteIndex = symbol.symbolIndex;
      }
    }
  }

  clear() {
    this.renderer?.clear();
    this.page?.remove();
    this.renderer = this.page = this.numbered = this.parsed = null;
    this.staffRegions = [];
    this.highlight(null);
  }

  staffAt(clientX, clientY) {
    if (!this.renderer) return null;
    const positions = new Map();
    for (const region of this.staffRegions) {
      if (!positions.has(region.svg)) {
        const matrix = region.svg.getScreenCTM();
        positions.set(region.svg, matrix && new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse()));
      }
      const at = positions.get(region.svg);
      if (!at || at.x < region.left || at.x > region.right || at.y < region.top - 3 || at.y > region.bottom + 3) continue;
      const bar = this.parsed.bars[region.bar];
      const nearest = region.anchors.reduce((best, point) => Math.abs(at.x - point.x) < Math.abs(at.x - best.x) ? point : best, { x: Infinity });
      const beat = 4 / bar.meter.beatType;
      const latest = Math.max(0, Math.ceil((bar.length - 1e-6) / beat) - 1);
      const progress = (at.x - region.start) / Math.max(1, region.end - region.start);
      const snapped = Math.min(latest, Math.max(0, Math.round(progress * bar.length / beat))) * beat;
      const offset = Math.abs(at.x - nearest.x) <= 8 && nearest.offset >= 0 && nearest.offset < bar.length ? nearest.offset : snapped;
      return { bar: region.bar, staff: region.staff, offset };
    }
    return null;
  }

  dragStep(head) {
    if (this.numbered) return 13;
    const matrix = head.ownerSVGElement?.getScreenCTM();
    return matrix ? Math.max(2.5, Math.hypot(matrix.c, matrix.d) * this.renderer.Drawer.calculatePixelDistance(.5)) : 5;
  }

  showNumbered({ parsed, title, zoom, layout }) {
    this.clear();
    this.zoom = zoom;
    this.width = this.surface.clientWidth;
    this.numbered = { parsed, title, layout };
    this.page = document.createElement('div');
    this.page.className = 'sheet-page numbered-sheet';
    this.surface.append(this.page);
    this.drawNumbered();
  }

  drawNumbered() {
    const { parsed, title, layout } = this.numbered;
    const maxWidth = document.documentElement.hasAttribute('data-score-fullscreen') ? 1330 : 1080;
    const width = Math.max(560, Math.min(maxWidth, Math.floor((this.width || this.surface.clientWidth || 760) / this.zoom)));
    const pages = numberedPages(parsed, title, width, { layout });
    for (const page of pages) {
      page.style.width = Number(page.getAttribute('width')) * this.zoom + 'px';
      page.style.height = 'auto';
    }
    this.page.replaceChildren(...pages);
  }

  highlight(group, wrong = false, follow = true) {
    this.group = group;
    this.marker.classList.toggle('wrong', wrong);
    this.positionMarker(follow);
  }

  boxes(bar, offset) {
    if (this.numbered) {
      const measure = this.page.querySelector('[data-bar="' + bar + '"]');
      if (!measure) return [];
      if (offset === undefined) return [measure.getBoundingClientRect()];
      const group = [...measure.querySelectorAll('[data-offset]')].find((item) => Math.abs(Number(item.dataset.offset) - offset) < .0001);
      return group ? [group.getBoundingClientRect()] : [];
    }
    const measures = this.renderer?.GraphicSheet.MeasureList[bar] || [];
    const boxes = [];
    for (const measure of measures) {
      for (const entry of measure.staffEntries) {
        if (offset !== undefined && Math.abs(entry.relInMeasureTimestamp.RealValue * 4 - offset) > 0.0001) continue;
        for (const voice of entry.graphicalVoiceEntries) {
          for (const note of voice.notes) {
            if (offset !== undefined && !note.sourceNote.Pitch) continue;
            const heads = note.getNoteheadSVGs() || [];
            if (!heads.length && offset === undefined && note.getSVGGElement()) heads.push(note.getSVGGElement());
            for (const head of heads) {
              const box = head.getBoundingClientRect();
              if (box.width && box.height) boxes.push(box);
            }
          }
        }
      }
    }
    return boxes;
  }

  reveal(bar) {
    const boxes = this.boxes(bar);
    if (!boxes.length) return;
    const top = Math.min(...boxes.map((box) => box.top));
    this.viewport.scrollTop += top - this.viewport.getBoundingClientRect().top - 50;
  }

  positionMarker(follow) {
    this.marker.hidden = true;
    if (!this.group) return;
    const boxes = this.boxes(this.group.bar, this.group.offset);
    if (!boxes.length) return;
    const surface = this.surface.getBoundingClientRect();
    const left = Math.min(...boxes.map((box) => box.left));
    const right = Math.max(...boxes.map((box) => box.right));
    const top = Math.min(...boxes.map((box) => box.top));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    Object.assign(this.marker.style, {
      left: `${left - surface.left - 7}px`,
      top: `${top - surface.top - 10}px`,
      width: `${right - left + 14}px`,
      height: `${bottom - top + 20}px`,
    });
    this.marker.hidden = false;
    const viewport = this.viewport.getBoundingClientRect();
    if (follow && (bottom + 18 > viewport.bottom || top - 18 < viewport.top)) {
      this.viewport.scrollTop += (top + bottom - viewport.top - viewport.bottom) / 2;
    }
  }
}
