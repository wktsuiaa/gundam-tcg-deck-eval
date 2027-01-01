'use client';

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  GundamCardPrint,
  MergedSynergyPair,
  SynergyGraphNode,
  SynergyPodGroup,
  SynergyVisualFamily,
} from '@/types/gundam';
import { SynergyCardTile, type PartnerBadgeInfo } from '@/components/SynergyGraphNode';

interface SynergyPodBandProps {
  pod: SynergyPodGroup;
  nodeById: Map<string, SynergyGraphNode>;
  mergedPairs: MergedSynergyPair[];
  focusId: string | null;
  focusIds: Set<string> | null;
  partnerInfo: Map<string, PartnerBadgeInfo>;
  onSelectCard: (cardNo: string) => void;
  onOpenDetails: (card: GundamCardPrint) => void;
}

interface ComputedPath {
  id: string;
  d: string;
  family: SynergyVisualFamily;
  stroke: string;
  strokeWidth: number;
  strokeDasharray?: string;
  strokeOpacity: number;
  markerId: string;
}

const FAMILY_STYLE: Record<
  SynergyVisualFamily,
  { color: string; dash?: string; width: number }
> = {
  LINK: { color: '#3B82F6', width: 2.1 },
  COMBO: { color: '#A855F7', dash: '8 3 2 3', width: 2.0 },
  SETUP: { color: '#38BDF8', dash: '5 3', width: 1.8 },
};

export function SynergyPodBand({
  pod,
  nodeById,
  mergedPairs,
  focusId,
  focusIds,
  partnerInfo,
  onSelectCard,
  onOpenDetails,
}: SynergyPodBandProps) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const corridorRef = useRef<HTMLDivElement | null>(null);
  const [svgSize, setSvgSize] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [paths, setPaths] = useState<ComputedPath[]>([]);

  const podMemberSet = useMemo(
    () => new Set([...pod.leftIds, ...pod.rightIds]),
    [pod.leftIds, pod.rightIds]
  );

  const visibleIntraPairs = useMemo(
    () =>
      mergedPairs.filter((pair) => {
        if (!podMemberSet.has(pair.source) || !podMemberSet.has(pair.target)) return false;
        const hitsFocus = focusId !== null && (pair.source === focusId || pair.target === focusId);
        return pair.primaryAtRest || hitsFocus;
      }),
    [mergedPairs, podMemberSet, focusId]
  );

  const computeRoutes = useCallback(() => {
    const grid = gridRef.current;
    const corridor = corridorRef.current;
    if (!grid || !corridor || typeof window === 'undefined' || window.innerWidth < 640) {
      setPaths([]);
      return;
    }

    const gr = grid.getBoundingClientRect();
    const w = Math.max(1, Math.round(gr.width));
    const h = Math.max(1, Math.round(gr.height));
    setSvgSize({ w, h });

    const cr = corridor.getBoundingClientRect();
    const cxMid = cr.left - gr.left + cr.width / 2;

    let leftLane = 0;
    let rightLane = 0;
    const nextPaths: ComputedPath[] = [];

    visibleIntraPairs.forEach((pair, idx) => {
      const sNode = nodeById.get(pair.source);
      const tNode = nodeById.get(pair.target);
      if (!sNode || !tNode) return;

      const sEl = grid.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(pair.source)}"]`);
      const tEl = grid.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(pair.target)}"]`);
      if (!sEl || !tEl) return;

      const sr = sEl.getBoundingClientRect();
      const tr = tEl.getBoundingClientRect();
      const fs = FAMILY_STYLE[pair.family];
      const active =
        focusId === null ? true : pair.source === focusId || pair.target === focusId;
      const strokeOpacity = focusId === null ? 0.42 : active ? 0.95 : 0.08;
      const strokeWidth = active && focusId !== null ? fs.width + 0.5 : fs.width;

      let d: string;
      if (sNode.podSide === tNode.podSide) {
        const sy = sr.top - gr.top + sr.height / 2;
        const ty = tr.top - gr.top + tr.height / 2;
        if (sNode.podSide === 'left') {
          const off = (leftLane++ % 3) * 5;
          const sx = sr.left - gr.left - 1;
          const tx = tr.left - gr.left - 1;
          const mx = Math.max(4, sx - 16 - off);
          d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${mx.toFixed(1)} ${sy.toFixed(1)}, ${mx.toFixed(1)} ${ty.toFixed(1)}, ${tx.toFixed(1)} ${ty.toFixed(1)}`;
        } else {
          const off = (rightLane++ % 3) * 5;
          const sx = sr.right - gr.left + 1;
          const tx = tr.right - gr.left + 1;
          const mx = Math.min(w - 4, sx + 16 + off);
          d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${mx.toFixed(1)} ${sy.toFixed(1)}, ${mx.toFixed(1)} ${ty.toFixed(1)}, ${tx.toFixed(1)} ${ty.toFixed(1)}`;
        }
      } else {
        const ltr = tr.left > sr.left;
        const sx = ltr ? sr.right - gr.left : sr.left - gr.left;
        const tx = ltr ? tr.left - gr.left : tr.right - gr.left;
        const off = ((idx % 3) - 1) * 4;
        const sy = sr.top - gr.top + sr.height / 2 + off;
        const ty = tr.top - gr.top + tr.height / 2 + off;
        d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${cxMid.toFixed(1)} ${sy.toFixed(1)}, ${cxMid.toFixed(1)} ${ty.toFixed(1)}, ${tx.toFixed(1)} ${ty.toFixed(1)}`;
      }

      nextPaths.push({
        id: pair.id,
        d,
        family: pair.family,
        stroke: fs.color,
        strokeWidth,
        strokeDasharray: fs.dash,
        strokeOpacity,
        markerId: `${pod.id}-${pair.family}`,
      });
    });

    setPaths(nextPaths);
  }, [visibleIntraPairs, nodeById, focusId, pod.id]);

  useLayoutEffect(() => {
    const raf = requestAnimationFrame(computeRoutes);
    const grid = gridRef.current;
    let ro: ResizeObserver | null = null;
    if (grid && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => computeRoutes());
      ro.observe(grid);
    }
    const handleResize = () => computeRoutes();
    window.addEventListener('resize', handleResize);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  }, [computeRoutes]);

  const renderTile = (id: string) => {
    const node = nodeById.get(id);
    if (!node) return null;
    return (
      <SynergyCardTile
        key={id}
        node={node}
        focused={focusId === id}
        dimmed={Boolean(focusIds && !focusIds.has(id))}
        partnerBadge={partnerInfo.get(id) ?? null}
        onSelect={onSelectCard}
        onOpenDetails={onOpenDetails}
      />
    );
  };

  return (
    <section
      data-pod-band={pod.id}
      className="relative flex min-w-0 flex-col gap-2 rounded-xl border border-white/[0.08] bg-[#0F141E] px-3.5 pb-3 pt-2.5"
    >
      <h3 className="text-[13px] font-bold tracking-tight text-slate-100">{pod.title}</h3>

      <div
        ref={gridRef}
        data-pod-grid={pod.id}
        className="relative grid min-w-0 grid-cols-1 gap-1.5 sm:grid-cols-[minmax(0,1fr)_84px_minmax(0,1fr)] sm:items-start sm:gap-0 sm:px-7"
      >
        <svg
          width={svgSize.w}
          height={svgSize.h}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[1] hidden overflow-visible sm:block"
        >
          <defs>
            <marker
              id={`${pod.id}-LINK`}
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <polygon points="0,0.8 7.6,4 0,7.2" fill="#3B82F6" />
            </marker>
            <marker
              id={`${pod.id}-COMBO`}
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <polygon points="0,0.8 7.6,4 0,7.2" fill="#A855F7" />
            </marker>
            <marker
              id={`${pod.id}-SETUP`}
              markerWidth="9"
              markerHeight="9"
              refX="7.5"
              refY="4.5"
              orient="auto"
            >
              <polygon
                points="0.8,1.2 8.2,4.5 0.8,7.8"
                fill="#0F141E"
                stroke="#38BDF8"
                strokeWidth="1.4"
              />
            </marker>
          </defs>

          {paths.map((p) => (
            <path
              key={p.id}
              d={p.d}
              fill="none"
              stroke={p.stroke}
              strokeWidth={p.strokeWidth}
              strokeDasharray={p.strokeDasharray}
              strokeOpacity={p.strokeOpacity}
              markerEnd={`url(#${p.markerId})`}
            />
          ))}
        </svg>

        <div className="relative z-[2] flex min-w-0 flex-col gap-1.5">
          {pod.leftIds.map(renderTile)}
        </div>

        <div ref={corridorRef} aria-hidden="true" className="hidden min-h-[40px] sm:block" />

        <div className="relative z-[2] flex min-w-0 flex-col gap-1.5">
          {pod.rightIds.map(renderTile)}
        </div>
      </div>
    </section>
  );
}
