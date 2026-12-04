import { useState, useRef, useEffect, useCallback } from "react";
import {
  Pencil,
  Highlighter,
  Square,
  Circle,
  Minus,
  MoveUpRight,
  Type,
  Eraser,
  Undo2,
  Trash2,
  Download,
  Grid,
} from "lucide-react";

const LOGICAL_WIDTH = 1200;
const LOGICAL_HEIGHT = 720;

const COLORS = [
  "#1e293b", // Slate 800
  "#4f46e5", // Indigo 600
  "#059669", // Emerald 600
  "#e11d48", // Rose 600
  "#d97706", // Amber 600
  "#0284c7", // Sky 600
  "#9333ea", // Purple 600
];

const WIDTHS = [2, 4, 8, 14];

const TOOLS = [
  { id: "pen", label: "Pen", icon: Pencil },
  { id: "highlighter", label: "Highlight", icon: Highlighter },
  { id: "line", label: "Line", icon: Minus },
  { id: "arrow", label: "Arrow", icon: MoveUpRight },
  { id: "rect", label: "Rectangle", icon: Square },
  { id: "circle", label: "Ellipse", icon: Circle },
  { id: "text", label: "Text", icon: Type },
  { id: "eraser", label: "Eraser", icon: Eraser },
];

function drawArrowhead(ctx, from, to, strokeWidth) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const headLen = Math.max(12, strokeWidth * 3.5);
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(
    to.x - headLen * Math.cos(angle - Math.PI / 6),
    to.y - headLen * Math.sin(angle - Math.PI / 6)
  );
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(
    to.x - headLen * Math.cos(angle + Math.PI / 6),
    to.y - headLen * Math.sin(angle + Math.PI / 6)
  );
  ctx.stroke();
}

function renderStroke(ctx, stroke) {
  if (!stroke) return;
  const { tool = "pen", color = "#4f46e5", width = 3, points = [], text = "" } = stroke;
  if (points.length === 0 && tool !== "text") return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (tool === "highlighter") {
    ctx.globalAlpha = 0.32;
    ctx.strokeStyle = color;
    ctx.lineWidth = width * 3.2;
  } else if (tool === "eraser") {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = width * 3.5;
  } else {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
  }

  if (tool === "text" && points[0] && text) {
    const fontSize = Math.max(16, 14 + width * 2);
    ctx.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillText(text, points[0].x, points[0].y);
    ctx.restore();
    return;
  }

  if (tool === "pen" || tool === "highlighter" || tool === "eraser") {
    ctx.beginPath();
    if (points.length === 1) {
      ctx.arc(points[0].x, points[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
    } else {
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length - 1; i++) {
        const midX = (points[i].x + points[i + 1].x) / 2;
        const midY = (points[i].y + points[i + 1].y) / 2;
        ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
      }
      const last = points[points.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
  } else if (points.length >= 2) {
    const start = points[0];
    const end = points[points.length - 1];

    if (tool === "line") {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    } else if (tool === "arrow") {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      drawArrowhead(ctx, start, end, width);
    } else if (tool === "rect") {
      ctx.beginPath();
      ctx.strokeRect(start.x, start.y, end.x - start.x, end.y - start.y);
    } else if (tool === "circle") {
      const rx = Math.abs(end.x - start.x) / 2;
      const ry = Math.abs(end.y - start.y) / 2;
      const cx = Math.min(start.x, end.x) + rx;
      const cy = Math.min(start.y, end.y) + ry;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  ctx.restore();
}

const CollaborativeWhiteboard = ({
  strokes = [],
  remoteCursor = null,
  onCommitStroke,
  onUndoLast,
  onClearBoard,
  onCursorMove,
}) => {
  const canvasRef = useRef(null);
  const lastCursorSentRef = useRef(0);

  const [tool, setTool] = useState("pen");
  const [color, setColor] = useState("#4f46e5");
  const [width, setWidth] = useState(4);
  const [showGrid, setShowGrid] = useState(true);
  const [draftStroke, setDraftStroke] = useState(null);

  // Floating text tool input
  const [textDraft, setTextDraft] = useState(null); // { x, y, value }

  const getCanvasPoint = useCallback((e) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
    const y = ((e.clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
    return {
      x: Math.round(Math.max(0, Math.min(LOGICAL_WIDTH, x)) * 10) / 10,
      y: Math.round(Math.max(0, Math.min(LOGICAL_HEIGHT, y)) * 10) / 10,
    };
  }, []);

  // Re-render board on strokes / draft / grid toggle
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    // Clean white background
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // Subtle alignment dot grid
    if (showGrid) {
      ctx.save();
      ctx.fillStyle = "#e2e8f0";
      for (let gx = 30; gx < LOGICAL_WIDTH; gx += 30) {
        for (let gy = 30; gy < LOGICAL_HEIGHT; gy += 30) {
          ctx.fillRect(gx - 1, gy - 1, 2, 2);
        }
      }
      ctx.restore();
    }

    for (const s of strokes) {
      renderStroke(ctx, s);
    }
    if (draftStroke) {
      renderStroke(ctx, draftStroke);
    }
  }, [strokes, draftStroke, showGrid]);

  const handlePointerDown = (e) => {
    const pt = getCanvasPoint(e);

    if (tool === "text") {
      setTextDraft({ x: pt.x, y: pt.y, value: "" });
      return;
    }

    e.currentTarget.setPointerCapture?.(e.pointerId);
    const newId =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `st-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    setDraftStroke({
      id: newId,
      tool,
      color,
      width,
      points: [pt],
    });
  };

  const handlePointerMove = (e) => {
    const pt = getCanvasPoint(e);

    // Throttled live cursor broadcast (every ~45ms)
    const now = Date.now();
    if (onCursorMove && now - lastCursorSentRef.current > 45) {
      lastCursorSentRef.current = now;
      onCursorMove(pt.x, pt.y, true);
    }

    if (!draftStroke) return;

    if (tool === "pen" || tool === "highlighter" || tool === "eraser") {
      setDraftStroke((prev) =>
        prev ? { ...prev, points: [...prev.points, pt] } : null
      );
    } else {
      // Shape preview keeps [startPt, currentPt]
      setDraftStroke((prev) =>
        prev ? { ...prev, points: [prev.points[0], pt] } : null
      );
    }
  };

  const finalizeDraft = () => {
    if (!draftStroke) return;
    if (onCommitStroke && draftStroke.points.length > 0) {
      onCommitStroke(draftStroke);
    }
    setDraftStroke(null);
  };

  const handlePointerLeave = () => {
    if (onCursorMove) {
      onCursorMove(0, 0, false);
    }
    if (draftStroke) {
      finalizeDraft();
    }
  };

  const handleCommitText = (e) => {
    e?.preventDefault();
    if (!textDraft) return;
    const trimmed = textDraft.value.trim();
    if (trimmed && onCommitStroke) {
      const newId =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `txt-${Date.now()}`;
      onCommitStroke({
        id: newId,
        tool: "text",
        color,
        width,
        points: [{ x: textDraft.x, y: textDraft.y }],
        text: trimmed,
      });
    }
    setTextDraft(null);
  };

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = url;
    link.download = `skillswap-whiteboard-${new Date().toISOString().slice(0, 10)}.png`;
    link.click();
  };

  return (
    <div className="flex flex-col h-full bg-slate-900 rounded-2xl overflow-hidden border border-slate-700/80 shadow-xl">
      {/* Whiteboard Toolbar */}
      <div className="bg-slate-800/95 border-b border-slate-700 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        {/* Drawing Tools */}
        <div className="flex flex-wrap items-center gap-1">
          {TOOLS.map((t) => {
            const Icon = t.icon;
            const active = tool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTool(t.id);
                  setTextDraft(null);
                }}
                title={t.label}
                className={`p-2 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
                  active
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-300 hover:bg-slate-700 hover:text-white"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden xl:inline text-[11px]">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Color & Size Controls */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                className={`w-5 h-5 rounded-full border-2 transition ${
                  color === c ? "border-white scale-110" : "border-slate-600"
                }`}
                style={{ backgroundColor: c }}
                title={`Color ${c}`}
              />
            ))}
          </div>

          <div className="h-5 w-px bg-slate-700 hidden sm:block"></div>

          <div className="flex items-center gap-1">
            {WIDTHS.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWidth(w)}
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition ${
                  width === w ? "bg-slate-600 text-white" : "text-slate-400 hover:bg-slate-700"
                }`}
                title={`Stroke width ${w}px`}
              >
                <span
                  className="rounded-full bg-current block"
                  style={{ width: Math.min(14, w + 2), height: Math.min(14, w + 2) }}
                />
              </button>
            ))}
          </div>

          <div className="h-5 w-px bg-slate-700 hidden sm:block"></div>

          {/* Board Utilities */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowGrid(!showGrid)}
              className={`p-2 rounded-lg transition ${
                showGrid ? "bg-slate-700 text-indigo-300" : "text-slate-400 hover:bg-slate-700"
              }`}
              title="Toggle dot grid"
            >
              <Grid className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onUndoLast}
              disabled={strokes.length === 0}
              className="p-2 rounded-lg text-slate-300 hover:bg-slate-700 disabled:opacity-40 transition"
              title="Undo last stroke"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (strokes.length > 0 && window.confirm("Clear the shared whiteboard for both participants?")) {
                  onClearBoard?.();
                }
              }}
              disabled={strokes.length === 0}
              className="p-2 rounded-lg text-rose-400 hover:bg-rose-500/20 disabled:opacity-40 transition"
              title="Clear whiteboard"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleExportPng}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 transition"
              title="Download whiteboard as PNG"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">PNG</span>
            </button>
          </div>
        </div>
      </div>

      {/* Canvas Viewport */}
      <div className="flex-1 bg-slate-950/70 flex items-center justify-center p-2 sm:p-3 overflow-hidden relative">
        <div className="relative w-full max-w-[1200px] aspect-[5/3] bg-white rounded-xl shadow-2xl overflow-hidden select-none">
          <canvas
            ref={canvasRef}
            width={LOGICAL_WIDTH}
            height={LOGICAL_HEIGHT}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finalizeDraft}
            onPointerCancel={finalizeDraft}
            onPointerLeave={handlePointerLeave}
            className="w-full h-full touch-none cursor-crosshair block"
          />

          {/* Live Partner Pointer Cursor */}
          {remoteCursor?.visible && (
            <div
              className="pointer-events-none absolute -translate-x-1 -translate-y-1 transition-all duration-75 z-20"
              style={{
                left: `${(remoteCursor.x / LOGICAL_WIDTH) * 100}%`,
                top: `${(remoteCursor.y / LOGICAL_HEIGHT) * 100}%`,
              }}
            >
              <div className="w-3 h-3 rounded-full bg-rose-500 ring-2 ring-white shadow"></div>
              <span className="ml-2 px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold shadow whitespace-nowrap">
                {remoteCursor.name?.split(" ")[0] || "Partner"}
              </span>
            </div>
          )}

          {/* Inline Canvas Text Label Box */}
          {textDraft && (
            <form
              onSubmit={handleCommitText}
              className="absolute z-30 flex items-center gap-1 bg-white p-1 rounded-lg shadow-xl border border-indigo-400"
              style={{
                left: `${Math.min(78, (textDraft.x / LOGICAL_WIDTH) * 100)}%`,
                top: `${Math.min(86, (textDraft.y / LOGICAL_HEIGHT) * 100)}%`,
              }}
            >
              <input
                type="text"
                autoFocus
                placeholder="Type label + Enter..."
                value={textDraft.value}
                onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setTextDraft(null);
                }}
                className="px-2 py-1 text-xs font-semibold text-slate-900 focus:outline-none w-40"
              />
              <button
                type="submit"
                className="px-2 py-1 rounded bg-indigo-600 text-white text-[10px] font-bold"
              >
                Add
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default CollaborativeWhiteboard;
