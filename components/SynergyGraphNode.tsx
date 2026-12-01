'use client';

import React, { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { AlertOctagon, AlertTriangle, Info } from 'lucide-react';
import type { DeckFlawSeverity, SynergyGraphNode as GraphNodeModel } from '@/types/gundam';
import { CARD_COLOR_META } from '@/lib/gundam-keywords';
import { CardArtwork } from '@/components/CardArtwork';

export interface FlowCardNodeData extends Record<string, unknown> {
  graphNode: GraphNodeModel;
  focused: boolean;
  dimmed: boolean;
}

export type FlowCardNode = Node<FlowCardNodeData, 'synergyCard'>;

function topSeverity(node: GraphNodeModel): DeckFlawSeverity | null {
  if (node.flaws.some((f) => f.severity === 'error')) return 'error';
  if (node.flaws.some((f) => f.severity === 'warning')) return 'warning';
  if (node.flaws.some((f) => f.severity === 'info')) return 'info';
  return null;
}

function SynergyGraphNodeComponent({ data }: NodeProps<FlowCardNode>) {
  const { graphNode, focused, dimmed } = data;
  const { card, qty, flaws, degree, isCommandPilot } = graphNode;
  const severity = topSeverity(graphNode);
  const cMeta = CARD_COLOR_META[card.color] ?? CARD_COLOR_META.Colorless;

  let containerStyle = 'border-white/15 bg-[#131822]';
  if (focused) {
    containerStyle = 'border-blue-400 bg-[#182234] ring-1 ring-blue-400/50';
  } else if (severity === 'error') {
    containerStyle = 'border-red-500/75 bg-[#201318]';
  } else if (severity === 'warning') {
    containerStyle = 'border-amber-400/65 bg-[#1E1A12]';
  } else if (severity === 'info') {
    containerStyle = 'border-slate-400/45 bg-[#131822]';
  }

  const primaryFlaw = flaws[0];

  return (
    <div
      className={`w-[228px] rounded-lg border p-2.5 text-left transition-opacity duration-150 ${containerStyle} ${
        dimmed ? 'opacity-25' : 'opacity-100'
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2 !w-2 !border-0 !bg-slate-500"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!h-2 !w-2 !border-0 !bg-slate-500"
      />

      <div className="flex items-start gap-2.5">
        <div className="h-12 w-9 shrink-0 overflow-hidden rounded border border-white/10 bg-[#0B0E14]">
          <CardArtwork card={card} className="h-full w-full" />
        </div>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="truncate text-xs font-semibold text-white" title={card.name}>
            {card.name}
          </div>
          <div className="flex items-center gap-1 font-mono text-[10px] tabular-nums text-slate-400">
            <span className={cMeta.text}>{cMeta.short}</span>
            <span aria-hidden="true">·</span>
            <span>{card.cardNo}</span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-slate-200">×{qty}</span>
          </div>
          <div className="flex items-center gap-1 font-mono text-[10px] tabular-nums text-slate-400">
            <span>{isCommandPilot ? 'Cmd-Pilot' : card.type}</span>
            <span aria-hidden="true">·</span>
            <span>Lv{card.lv ?? '-'}</span>
            <span aria-hidden="true">·</span>
            <span>C{card.cost ?? '-'}</span>
          </div>
        </div>
      </div>

      <div className="mt-2 border-t border-white/[0.06] pt-1.5">
        {primaryFlaw ? (
          <div
            className={`flex items-center gap-1.5 text-[10px] font-medium ${
              primaryFlaw.severity === 'error'
                ? 'text-red-300'
                : primaryFlaw.severity === 'warning'
                ? 'text-amber-300'
                : 'text-slate-300'
            }`}
          >
            {primaryFlaw.severity === 'error' ? (
              <AlertOctagon className="h-3 w-3 shrink-0 text-red-400" />
            ) : primaryFlaw.severity === 'warning' ? (
              <AlertTriangle className="h-3 w-3 shrink-0 text-amber-400" />
            ) : (
              <Info className="h-3 w-3 shrink-0 text-slate-400" />
            )}
            <span className="truncate">
              {primaryFlaw.title}
              {flaws.length > 1 ? ` (+${flaws.length - 1})` : ''}
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-slate-400">
            <span>{degree} connections</span>
            {card.link && <span className="truncate max-w-[118px] text-blue-300">{card.link}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

export const SynergyGraphNodeMemo = memo(SynergyGraphNodeComponent);
