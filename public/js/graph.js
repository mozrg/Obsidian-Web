import { extractWikilinks } from './markdown.js';

export class KnowledgeGraph {
  constructor({ miniCanvas, fullCanvas, onSelectTitle }) {
    this.miniCanvas = miniCanvas;
    this.fullCanvas = fullCanvas;
    this.onSelectTitle = onSelectTitle;

    this.nodes = [];
    this.edges = [];
    this.activeTitleKey = null;
    this.onlineByNoteId = new Map();

    this.camera = { x: 0, y: 0, zoom: 1 };
    this.dragNode = null;
    this.hoverNode = null;
    this.isPanning = false;
    this.panStart = { x: 0, y: 0 };
    this.dragMoved = false;

    this.attachEvents(miniCanvas);
    this.attachEvents(fullCanvas);
    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);
  }

  sync(notes, activeNote, onlineUsers = []) {
    this.activeTitleKey = activeNote ? activeNote.title.toLowerCase() : null;

    this.onlineByNoteId = new Map();
    for (const u of onlineUsers) {
      if (!u.noteId) continue;
      if (!this.onlineByNoteId.has(u.noteId)) this.onlineByNoteId.set(u.noteId, []);
      this.onlineByNoteId.get(u.noteId).push(u);
    }

    const oldMap = new Map(this.nodes.map((n) => [n.key, n]));
    const nodeMap = new Map();
    const edges = [];

    for (const note of notes) {
      const key = (note.title || '').toLowerCase();
      const prev = oldMap.get(key);
      nodeMap.set(key, {
        key,
        id: note.id,
        title: note.title,
        folder: note.folder || '',
        exists: true,
        x: prev ? prev.x : (Math.random() - 0.5) * 200,
        y: prev ? prev.y : (Math.random() - 0.5) * 200,
        vx: prev ? prev.vx : 0,
        vy: prev ? prev.vy : 0,
        degree: 0
      });
    }

    for (const note of notes) {
      const sourceKey = (note.title || '').toLowerCase();
      for (const targetTitle of extractWikilinks(note.content)) {
        const targetKey = targetTitle.toLowerCase();
        if (!targetKey || targetKey === sourceKey) continue;
        if (!nodeMap.has(targetKey)) {
          const prev = oldMap.get(targetKey);
          nodeMap.set(targetKey, {
            key: targetKey,
            id: null,
            title: targetTitle,
            folder: '',
            exists: false,
            x: prev ? prev.x : (Math.random() - 0.5) * 220,
            y: prev ? prev.y : (Math.random() - 0.5) * 220,
            vx: prev ? prev.vx : 0,
            vy: prev ? prev.vy : 0,
            degree: 0
          });
        }
        edges.push({ source: sourceKey, target: targetKey });
        nodeMap.get(sourceKey).degree++;
        nodeMap.get(targetKey).degree++;
      }
    }

    this.nodes = Array.from(nodeMap.values());
    this.edges = edges;
  }

  zoom(factor) {
    this.camera.zoom = Math.max(0.35, Math.min(3, this.camera.zoom * factor));
  }

  resetView() {
    this.camera = { x: 0, y: 0, zoom: 1 };
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    for (const c of [this.miniCanvas, this.fullCanvas]) {
      if (!c || c.offsetParent === null) continue;
      const rect = c.parentElement.getBoundingClientRect();
      c.width = Math.max(1, Math.floor(rect.width * dpr));
      c.height = Math.max(1, Math.floor(rect.height * dpr));
    }
  }

  getNodeColor(node, isActive) {
    if (isActive) return '#f59e0b';
    if (!node.exists) return '#3f3f4a';
    if (node.folder.includes('Systems')) return '#8b5cf6';
    if (node.folder.includes('References')) return '#38bdf8';
    if (node.folder.includes('Scripts')) return '#10b981';
    if (node.folder.includes('Промпты')) return '#ec4899';
    return '#a78bfa';
  }

  stepPhysics() {
    const nodes = this.nodes;
    const byKey = new Map(nodes.map((n) => [n.key, n]));

    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy + 0.1;
        const dist = Math.sqrt(distSq);
        const force = 1900 / distSq;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (a !== this.dragNode) {
          a.vx -= fx;
          a.vy -= fy;
        }
        if (b !== this.dragNode) {
          b.vx += fx;
          b.vy += fy;
        }
      }
    }

    for (const e of this.edges) {
      const a = byKey.get(e.source);
      const b = byKey.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const force = (dist - 96) * 0.024;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      if (a !== this.dragNode) {
        a.vx += fx;
        a.vy += fy;
      }
      if (b !== this.dragNode) {
        b.vx -= fx;
        b.vy -= fy;
      }
    }

    for (const n of nodes) {
      if (n === this.dragNode) continue;
      n.vx += -n.x * 0.008;
      n.vy += -n.y * 0.008;
      n.vx *= 0.84;
      n.vy *= 0.84;
      n.x += n.vx;
      n.y += n.vy;
    }
  }

  draw(canvas) {
    if (!canvas || canvas.offsetParent === null) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;

    const isMini = canvas === this.miniCanvas;
    const effectiveZoom = isMini ? this.camera.zoom * 0.54 : this.camera.zoom;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    ctx.translate(w / 2 + this.camera.x, h / 2 + this.camera.y);
    ctx.scale(effectiveZoom, effectiveZoom);

    const byKey = new Map(this.nodes.map((n) => [n.key, n]));
    const connected = new Set();
    if (this.hoverNode) {
      connected.add(this.hoverNode.key);
      for (const e of this.edges) {
        if (e.source === this.hoverNode.key) connected.add(e.target);
        if (e.target === this.hoverNode.key) connected.add(e.source);
      }
    }

    for (const e of this.edges) {
      const a = byKey.get(e.source);
      const b = byKey.get(e.target);
      if (!a || !b) continue;
      const hl =
        this.hoverNode &&
        (e.source === this.hoverNode.key || e.target === this.hoverNode.key);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = hl
        ? '#f59e0b'
        : this.hoverNode
          ? 'rgba(130,130,150,0.16)'
          : 'rgba(167,139,250,0.28)';
      ctx.lineWidth = hl ? 1.8 : 1;
      ctx.stroke();
    }

    for (const n of this.nodes) {
      const isActive = n.key === this.activeTitleKey;
      const isHovered = this.hoverNode && this.hoverNode.key === n.key;
      const isDimmed = this.hoverNode && !connected.has(n.key);
      const radius = Math.min(11, 5 + n.degree * 0.9) + (isActive ? 2 : 0);

      ctx.globalAlpha = isDimmed ? 0.2 : 1;

      // Live collaborator rings
      const viewers = n.id ? this.onlineByNoteId.get(n.id) || [] : [];
      viewers.forEach((viewer, idx) => {
        ctx.beginPath();
        ctx.arc(n.x, n.y, radius + 4 + idx * 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = viewer.color || '#10b981';
        ctx.lineWidth = viewer.isTyping ? 2.4 : 1.5;
        ctx.stroke();
      });

      ctx.beginPath();
      ctx.arc(n.x, n.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = this.getNodeColor(n, isActive);
      ctx.fill();

      if (!n.exists) {
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = '#9ca3af';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.font = `${isActive || isHovered ? '600 ' : ''}11px Inter, sans-serif`;
      ctx.fillStyle = isActive || isHovered ? '#ffffff' : n.exists ? '#d4d4de' : '#7b7b8d';
      ctx.textAlign = 'center';
      ctx.fillText(n.title, n.x, n.y + radius + 13);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  getCoords(canvas, clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const effectiveZoom = canvas === this.miniCanvas ? this.camera.zoom * 0.54 : this.camera.zoom;
    return {
      x: (clientX - rect.left - rect.width / 2 - this.camera.x) / effectiveZoom,
      y: (clientY - rect.top - rect.height / 2 - this.camera.y) / effectiveZoom
    };
  }

  findNodeAt(x, y) {
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i];
      const dx = n.x - x;
      const dy = n.y - y;
      if (dx * dx + dy * dy <= 16 * 16) return n;
    }
    return null;
  }

  attachEvents(canvas) {
    if (!canvas) return;
    canvas.addEventListener('mousedown', (e) => {
      const pos = this.getCoords(canvas, e.clientX, e.clientY);
      const node = this.findNodeAt(pos.x, pos.y);
      this.dragMoved = false;
      if (node) {
        this.dragNode = node;
      } else {
        this.isPanning = true;
        this.panStart = {
          x: e.clientX - this.camera.x,
          y: e.clientY - this.camera.y
        };
      }
    });

    canvas.addEventListener('mousemove', (e) => {
      const pos = this.getCoords(canvas, e.clientX, e.clientY);
      if (this.dragNode) {
        this.dragMoved = true;
        this.dragNode.x = pos.x;
        this.dragNode.y = pos.y;
        this.dragNode.vx = 0;
        this.dragNode.vy = 0;
      } else if (this.isPanning) {
        this.dragMoved = true;
        this.camera.x = e.clientX - this.panStart.x;
        this.camera.y = e.clientY - this.panStart.y;
      } else {
        this.hoverNode = this.findNodeAt(pos.x, pos.y);
        canvas.style.cursor = this.hoverNode ? 'pointer' : 'grab';
      }
    });

    window.addEventListener('mouseup', () => {
      if (this.dragNode && !this.dragMoved && this.onSelectTitle) {
        this.onSelectTitle(this.dragNode.title);
      }
      this.dragNode = null;
      this.isPanning = false;
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoom(e.deltaY < 0 ? 1.12 : 0.89);
      },
      { passive: false }
    );
  }

  animate() {
    this.stepPhysics();
    this.draw(this.miniCanvas);
    this.draw(this.fullCanvas);
    requestAnimationFrame(this.animate);
  }
}
